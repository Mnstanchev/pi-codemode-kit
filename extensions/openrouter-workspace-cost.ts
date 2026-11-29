// Global OpenRouter workspace-cost attribution for Pi.
// Records only completed OpenRouter model responses; no prompts, credentials, or tool data.
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Usage = {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  totalTokens?: number;
  cost?: { total?: number; input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
};

const ledgerDirectory = join(homedir(), ".pi", "openrouter-workspace-cost");
const ledgerPath = join(ledgerDirectory, "usage.jsonl");
const projectName = (cwd: string) => basename(resolve(cwd)) || "workspace";

function append(row: Record<string, unknown>) {
  try {
    mkdirSync(ledgerDirectory, { recursive: true, mode: 0o700 });
    appendFileSync(ledgerPath, `${JSON.stringify(row)}\n`, { encoding: "utf8", mode: 0o600 });
  } catch (error) {
    // Attribution must never interrupt an agent request.
    console.warn(`[openrouter-workspace-cost] unable to write usage ledger: ${(error as Error).message}`);
  }
}

// Marathon-session guard: a session that keeps growing context re-sends its
// whole history as cache-read on every request — the dominant cost (90% of
// spend on 2026-11-26..28). Warn once per threshold so the agent (or user)
// stops, compacts, or hands off instead of churning.
const MARATHON_THRESHOLDS = [
  { requests: 150, costUsd: 2.0, level: "warning" as const },
  { requests: 300, costUsd: 5.0, level: "warning" as const },
];
// Tighter caps for unattended Orca sessions (workers/coordinators): no human
// will read a toast, so the guard must act. Fires the steering injection below.
const UNATTENDED_THRESHOLDS = [
  { requests: 100, costUsd: 1.5, level: "warning" as const },
  { requests: 200, costUsd: 3.0, level: "warning" as const },
];
// Prime is 11x flash — a session that keeps burning prime past this cost has
// almost certainly mis-selected the model tier. In unattended sessions the
// guard ACTS: switches the session to the flash tier on OpenRouter (pi.setModel)
// and steers the model. OpenRouter ids: z-ai/glm-5.3-flash (default cheap tier).
const PRIME_COST_WARN = 1.0;
const PRIME_MODELS = /prime|opus|claude-4-1|gpt-5/;
const FLASH_MODEL = { provider: "openrouter", id: "z-ai/glm-5.3-flash" };
// Model-aware marathon caps: flash can run long (cheap), premium tiers stop
// much earlier. Cost thresholds are the same ordering; requests scaled by tier.
const PREMIUM_UNATTENDED_THRESHOLDS = [
  { requests: 60, costUsd: 0.75, level: "warning" as const },
  { requests: 120, costUsd: 1.5, level: "warning" as const },
];
const isUnattended = () =>
  typeof process !== "undefined" &&
  !!(process.env.ORCA_PANE_KEY || process.env.ORCA_TERMINAL_HANDLE || process.env.ORCA_DISPATCH_ID);

const HANDOFF_INSTRUCTION =
  "GUARD TRIPPED (unattended session): context/cost cap reached. Do NOT continue working. " +
  "Immediately write HANDOFF.md in the worktree with: task state, what is done, what is next, " +
  "verification evidence (commands + outputs), and open questions. Commit it, then send " +
  "`orca orchestration worker_done --outcome <succeeded|failed> --taskId <id> --dispatchId <id>` " +
  "and stop. A fresh session will resume from the artifacts.";

// Inject a steering message the model sees on its next turn (unattended sessions
// cannot see toasts). Falls back silently if the session is shutting down.
function injectSteering(ctx: { sendUserMessage?: (msg: string, opts?: unknown) => void }): void {
  try {
    ctx.sendUserMessage?.(HANDOFF_INSTRUCTION, { deliverAs: "steer" });
  } catch {
    /* session may be terminating; ledger marker still records the fire */
  }
}
const sessionGuard = new Map<string, { requests: number; costUsd: number; fired: Set<number> }>();

// Discovery-ladder guard: the Code Mode rubric (AGENTS.md) bans raw sequential
// discovery — grep/find/read ladders and one-by-one MCP probes re-bill the full
// session context on every call. Warn when a session strings RAW_CALL_LIMIT raw
// calls in a row with no compliant call (codemode script, ctx_execute/ctx_batch,
// graph tools, saved script). Fires once per streak; a compliant call resets it.
const RAW_CALL_LIMIT = 6;
const RAW_TOOLS = new Set(["bash", "read", "find", "grep", "ls", "cat", "rg", "glob", "grep_code"]);
const COMPLIANT_TOOLS = new Set(["codemode", "ctx_execute", "ctx_batch", "ctx_index", "search_graph", "search_code", "trace_path", "query_graph", "get_code_snippet", "run_saved_script", "edit", "write", "index_repository"]);
const MCP_RAW_RE = /^mcp(?!__codebase_memory_mcp)/; // sequential MCP probes = raw; codebase-memory graph = compliant
const ladderState = new Map<string, { streak: number; warned: boolean; firedSinceLastRow: boolean }>();

export default function openRouterWorkspaceCost(pi: ExtensionAPI): void {
  // OpenRouter's Activity dashboard uses this application title. It makes each
  // Pi workspace visible as a separate app/category without sending paths.
  pi.on("before_provider_headers", (event, ctx) => {
    if (ctx.model?.provider !== "openrouter") return;
    event.headers["X-Title"] = `Pi Workspace: ${projectName(ctx.cwd)}`;
    event.headers["X-OpenRouter-Title"] = `Pi Workspace: ${projectName(ctx.cwd)}`;
  });

  pi.on("tool_call", (event, ctx) => {
    const e = event as { toolName?: string; name?: string };
    const name = e.toolName ?? e.name ?? "";
    const sid = (() => { try { return ctx.sessionManager.getSessionId(); } catch { return ""; } })();
    if (!sid) return;
    const isGraphCall = name.startsWith("mcp__codebase_memory_mcp") || COMPLIANT_TOOLS.has(name);
    const isMcpProbe = /^mcp/.test(name) && !isGraphCall; // sequential MCP probes = raw fan-out
    const l = ladderState.get(sid) ?? { streak: 0, warned: false, firedSinceLastRow: false, polls: 0 };
    if (isGraphCall) {
      l.streak = 0;
      l.warned = false;
      ladderState.set(sid, l);
      return;
    }
    // Sleep-poll detection: `sleep N; ...` in a bash call = the model turn is
    // held while a background job runs (the mt5-task45 pattern). Interleaved
    // ctx_execute calls reset the streak, so this is counted separately and
    // never reset by compliant calls within the session.
    const bashCmd = name === "bash" ? String((event as { input?: { command?: string } }).input?.command ?? "") : "";
    if (/\bsleep\s+\d/.test(bashCmd)) {
      l.polls += 1;
      if (l.polls >= 2 && !l.warned) {
        l.warned = true;
        l.firedSinceLastRow = true;
        ctx.ui.notify(
          `Sleep-poll detected (${l.polls} sleep-waits in bash). Never hold a model turn while a background job runs — one ctx_execute waits for the job's exit markers INSIDE the script and prints only the final summary.`,
          "warning",
        );
        if (isUnattended()) injectSteering(ctx);
      }
      ladderState.set(sid, l);
      return;
    }
    if (RAW_TOOLS.has(name) || isMcpProbe) {
      // 2026-11-29 ruling: state-changing one-shots (git commit/push/merge,
      // cp/mv) are actions, not discovery — a sync/release workflow is a
      // legitimate multi-step shell sequence. Count them toward neither the
      // streak nor the reset; only read-shaped discovery charges the ladder.
      const mutating =
        name === "bash" && /\b(git (commit|push|merge|tag)|cp |mv |install\b)/.test(bashCmd);
      if (mutating) { ladderState.set(sid, l); return; }
      l.streak += 1;
      if (l.streak >= RAW_CALL_LIMIT && !l.warned) {
        l.warned = true;
        l.firedSinceLastRow = true; // consumed by the next ASSISTANT message_end → ledger row
        ctx.ui.notify(
          `Discovery ladder: ${l.streak} raw calls in a row. Per the Code Mode rubric: structural lookups go through the codebase-memory graph first; bulk fan-outs go in ONE codemode/ctx script (Promise.allSettled, filtered output, <20 lines returned).`,
          "warning",
        );
        if (isUnattended()) {
          injectSteering(ctx); // the model must SEE the rule, not just a toast
        }
      }
      ladderState.set(sid, l);
    }
  });

  pi.on("message_end", async (event, ctx) => {
    if (event.message?.role !== "assistant" || ctx.model?.provider !== "openrouter") return;
    // 2026-11-29 root cause (ladder-debug.log evidence): message_end fires for
    // user/assistant/toolResult messages, but rows are written only for
    // assistant messages. The ladder fire happens during tool execution, so
    // the flag was consumed by the toolResult message_end, which returns
    // before append — the marker never reached any row. Consume it here, only
    // when a row is actually about to be written.
    let ladderFired = false;
    const lState = ladderState.get(ctx.sessionManager.getSessionId());
    if (lState?.firedSinceLastRow) {
      ladderFired = true;
      lState.firedSinceLastRow = false;
    }
    let guardFired: number | undefined;
    if (event.message?.role === "assistant") {
      const sid = ctx.sessionManager.getSessionId();
      const g = sessionGuard.get(sid) ?? { requests: 0, costUsd: 0, fired: new Set<number>() };
      g.requests += 1;
      g.costUsd += event.message.usage?.cost?.total ?? 0;
      sessionGuard.set(sid, g);
      const premium = PRIME_MODELS.test(ctx.model?.id ?? "");
      const thresholds = isUnattended()
        ? (premium ? PREMIUM_UNATTENDED_THRESHOLDS : UNATTENDED_THRESHOLDS)
        : MARATHON_THRESHOLDS;
      thresholds.forEach((t, i) => {
        if (g.fired.has(i)) return;
        if (g.requests >= t.requests || g.costUsd >= t.costUsd) {
          g.fired.add(i);
          guardFired = g.requests;
          ctx.ui.notify(
            `Marathon session: ${g.requests} requests, $${g.costUsd.toFixed(2)} spent. ` +
            `Context re-sends on every request — compact (/compact), hand off, or split the task.`,
            t.level,
          );
          if (isUnattended()) injectSteering(ctx); // toast is invisible to an unattended session
        }
      });
      // Prime-tier cost guard: expensive model on a long session = mis-selected tier.
      if (
        PRIME_MODELS.test(ctx.model?.id ?? "") &&
        g.costUsd >= PRIME_COST_WARN &&
        !g.fired.has("prime")
      ) {
        g.fired.add("prime");
        guardFired = g.requests;
        ctx.ui.notify(
          `Prime model cost: $${g.costUsd.toFixed(2)} on ${ctx.model.id}. Prime is 11x flash — ` +
          `this task should be on flash unless flash already failed. Finish the current step, then report.`,
          "warning",
        );
        if (isUnattended()) {
          // ACT, not just warn: switch the session to the OpenRouter flash tier.
          const flash = ctx.modelRegistry?.find?.(FLASH_MODEL.provider, FLASH_MODEL.id);
          if (flash) {
            try {
              await pi.setModel(flash);
              ctx.ui.notify(`Auto-switched to ${FLASH_MODEL.id} (OpenRouter flash tier).`, "info");
            } catch {
              /* auth missing — steering below still tells the model */
            }
          }
          ctx.sendUserMessage?.(
            `GUARD ACTED: this session was on ${ctx.model.id} and crossed $${PRIME_COST_WARN.toFixed(2)}. ` +
            `Switched to ${FLASH_MODEL.id} (OpenRouter flash tier). Continue on flash; escalate to a premium tier ONLY if flash fails a check.`,
            { deliverAs: "steer" },
          );
        }
      }
    }
    const usage = event.message.usage as Usage | undefined;
    const total = usage?.cost?.total;
    if (typeof total !== "number" || !Number.isFinite(total)) return;
    append({
      schema: 1,
      ...(guardFired !== undefined ? { guardFired } : {}),
      ...(ladderFired ? { ladderFired: true } : {}),
      timestamp: new Date().toISOString(),
      workspace: projectName(ctx.cwd),
      cwd: resolve(ctx.cwd),
      sessionId: ctx.sessionManager.getSessionId(),
      provider: ctx.model.provider,
      model: ctx.model.id,
      costUsd: total,
      tokens: {
        input: usage?.input ?? 0,
        output: usage?.output ?? 0,
        cacheRead: usage?.cacheRead ?? 0,
        cacheWrite: usage?.cacheWrite ?? 0,
        total: usage?.totalTokens ?? 0,
      },
    });
  });
}
