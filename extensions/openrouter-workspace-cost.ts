// Global OpenRouter workspace-cost attribution for Pi.
// Records only completed OpenRouter model responses; no prompts, credentials, or tool data.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { recordDecision } from "./decision-store.ts";
import { bindSteerSender, deliverSteer } from "./steer.ts";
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

// PI_LEDGER_DIR: tests must never write fake sessions into the real cost ledger (2026-12-14: they did)
const ledgerDirectory = process.env.PI_LEDGER_DIR || join(homedir(), ".pi", "openrouter-workspace-cost");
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
// Config-as-data (PLAN-self-calibrating.md v2.2): guard thresholds, model
// tiers and policies live in CONFIG-harness.json with provenance; guard change
// = reviewable config diff. Missing file = embedded defaults below (the guard
// must still boot if config is absent).
type Threshold = { requests: number; costUsd: number; level?: string };
type HarnessConfig = {
  cost?: { staticThresholdsMode?: string; churn?: { attended?: number; unattended?: number; minContextTokens?: number }; contextUtilization?: { soft?: number; hard?: number }; contextBudgetSoft?: number; contextBudgetHard?: number; marathon?: Threshold[]; unattended?: Threshold[]; premiumUnattended?: Threshold[]; primeWarnUsd?: number; flashModel?: { provider: string; id: string } };
  identicalRetry?: { enabled?: boolean };
  ladder?: { rawCallLimit?: number };
};
let CFG: HarnessConfig = {};
try { CFG = JSON.parse(readFileSync(join(homedir(), ".pi", "agent", "CONFIG-harness.json"), "utf8")) as HarnessConfig; } catch { /* missing config = defaults */ }
const MARATHON_THRESHOLDS: Threshold[] = CFG.cost?.marathon ?? [
  { requests: 150, costUsd: 2.0 },
  { requests: 300, costUsd: 5.0 },
];
// Tighter caps for unattended Orca sessions (workers/coordinators): no human
// will read a toast, so the guard must act. Fires the steering injection below.
const UNATTENDED_THRESHOLDS: Threshold[] = CFG.cost?.unattended ?? [
  { requests: 100, costUsd: 1.5 },
  { requests: 200, costUsd: 3.0 },
];
// Prime is 11x flash — a session that keeps burning prime past this cost has
// almost certainly mis-selected the model tier. In unattended sessions the
// guard ACTS: switches the session to the flash tier on OpenRouter (pi.setModel)
// and steers the model. OpenRouter ids: z-ai/glm-5.3-flash (default cheap tier).
// PRIME_GUARD_WARN_USD overrides the threshold — acceptance tests only.
const PRIME_COST_WARN = Number(process.env.PRIME_GUARD_WARN_USD) || CFG.cost?.primeWarnUsd || 1.0;
const PRIME_MODELS = /prime|opus|claude-4-1|gpt-5/;
const FLASH_MODEL = CFG.cost?.flashModel ?? { provider: "openrouter", id: "z-ai/glm-5.3-flash" };
// Model-aware marathon caps: flash can run long (cheap), premium tiers stop
// much earlier. Cost thresholds are the same ordering; requests scaled by tier.
const PREMIUM_UNATTENDED_THRESHOLDS: Threshold[] = CFG.cost?.premiumUnattended ?? [
  { requests: 60, costUsd: 0.75 },
  { requests: 120, costUsd: 1.5 },
];
const isUnattended = () =>
  typeof process !== "undefined" &&
  !!(process.env.ORCA_PANE_KEY || process.env.ORCA_TERMINAL_HANDLE || process.env.ORCA_DISPATCH_ID);

const HANDOFF_INSTRUCTION =
  "GUARD TRIPPED (unattended session): context/cost cap reached. Do NOT continue working. " +
  "Immediately write HANDOFF.md in the worktree with: task state, what is done, what is next, " +
  "verification evidence (commands + outputs), and open questions. Commit it, then send " +
  "`orca orchestration worker_done --outcome <succeeded|failed> --taskId <id> --dispatchId <id>` " +
  "and END THE SESSION - a fresh session resumes from it via ctx_search. Do not start new work lines."; 

// Inject a steering message the model sees on its next turn. Falls back
// silently if the session is shutting down. Every steer is recorded in the
// hash-chained decision store so a later turn cannot honestly claim it was
// never told (2026-11-29 item 18; survives compaction).
// 2026-12-06: the event ctx has NO sendUserMessage (typeof undefined — probe
// evidence); the old `ctx.sendUserMessage?.()` silently no-op'd every steer.
// Delivery now goes through steer.ts bound to the pi object; same-kind steers
// coalesce (60s) so a flood of fires cannot stack 48 messages.
function injectSteering(
  ctx: { sessionManager?: { getSessionId?: () => string } },
  text?: string,
  kindOverride?: string,
): void {
  const msg = text ?? HANDOFF_INSTRUCTION;
  let sid = "";
  try { sid = ctx.sessionManager?.getSessionId?.() ?? ""; } catch { /* sid is best-effort */ }
  // 2026-12-16: the derived kind embedded the varying WHY text, so two fires with different
  // numbers never coalesced and each burned a rate-cap slot. Guard steers pass a stable kind.
  const kind = kindOverride ?? (text ? text.slice(0, 28).replace(/\W+/g, "-").toLowerCase() : "handoff");
  deliverSteer(sid, kind, msg);
}
// 2026-12-09 (example-app worker autopsy): glm-flash read the ladder steer 4x
// across two sessions and kept stacking raw calls — the steer demanded a
// behavior change without showing the working form. Now it carries the exact
// copy-paste shape and the saved scripts that already implement it.
const LADDER_STEER =
  "GUARD STEER (discovery ladder, again): you keep stacking raw bash/read/grep calls. " +
  "Working form — ONE call: `await tools.ctx_execute({language:'shell', code:/* all lookups here */, intent:'…'})`, " +
  "or run_saved_script(name='read_files', args={paths:[…]}) for plain reads, " +
  "or search_graph for structural lookups. Multi-part: Promise.allSettled, print <20 lines. " +
  "Copy a tested skeleton from the code-mode-recipes skill. Continue the task — next streak costs a turn.";
// 2026-12-09 (example-app worker autopsy): the sleep-poll steer described the
// pattern abstractly; glm-flash then hand-rolled broken detached wrappers for
// ~4 minutes and lost one aborted turn. The sanctioned pattern already exists
// as a saved script — name it so any model can comply in one call.
const SLEEP_STEER =
  "GUARD STEER (sleep-poll): you are holding a model turn while a background job runs. " +
  "Do NOT hand-roll a wrapper. Call run_saved_script(name='wait-for-job', args={cmd:'<your command>', timeoutS:600}) — " +
  "it launches detached, waits inside the subprocess, and returns only the final summary.";
// Decision A (2026-12-14): a cost/context fire is a CHECKPOINT, not a stop. Per-request cost
// grows ~7x from request 0 to 700 (ledger), so the guard compacts the session itself and the
// task continues from a small context. No model compliance needed. Fallback (no ctx.compact,
// or cooldown): the old HANDOFF stop-order. Attended sessions only auto-compact at ctx hard.
const CHECKPOINT_COOLDOWN_REQUESTS = 25;
const MAX_AUTO_COMPACTS = 3;
function sessionIdOf(rawCtx: object): string {
  try { return (rawCtx as { sessionManager?: { getSessionId?: () => string } }).sessionManager?.getSessionId?.() ?? ""; } catch { return ""; }
}
function autoCompact(
  rawCtx: object,
  g: { requests: number; compactedAt?: number; compactCount?: number; costUsd?: number; costAtFirstFire?: number; churnSteered?: boolean; promptTok?: number; churnCapFired?: boolean; pendingCompact?: string },
  why: string,
): boolean {
  const ctx = rawCtx as { compact?: (o: unknown) => void; isIdle?: () => boolean; ui?: { notify?: (m: string, l?: string) => void } };
  if (typeof ctx.compact !== "function") return false;
  if (g.compactedAt !== undefined && g.requests - g.compactedAt < CHECKPOINT_COOLDOWN_REQUESTS) return false;
  // 2026-12-14: a compaction that does not shrink the context must not loop - after 3 the stop-order takes over.
  if ((g.compactCount ?? 0) >= MAX_AUTO_COMPACTS) return false;
  // 2026-12-29: compacting while a run is in flight aborts the running operation ("Operation aborted").
  // Defer to agent_settled (idle) instead of hard-stopping mid-task.
  if (typeof ctx.isIdle === "function" && !ctx.isIdle()) { g.pendingCompact = why; return true; }
  g.compactCount = (g.compactCount ?? 0) + 1;
  g.compactedAt = g.requests;
  // Re-arm: post-fire churn now measures spend since THIS checkpoint (still burning after a
  // compaction = stuck -> stop-order), and the window churn counter restarts on the small context.
  if (g.costUsd !== undefined) { g.costAtFirstFire = g.costUsd; g.churnSteered = false; }
  g.promptTok = 0; g.churnCapFired = false;
  try {
    // 2026-12-16: the checkpoint steer used to be delivered on the ACCEPT of ctx.compact, not
    // on the fact of it — a failed or lost compaction still told the model "the session was
    // auto-compacted. Continue from the summary" with no summary and nothing to continue
    // (live: that steer landed as prompt #1 of a fresh session, 0.008 USD of work to recover).
    // Deliver from onComplete, and only while the pane is still in the session that fired.
    const sidAtFire = sessionIdOf(rawCtx);
    const stillHere = () => sessionIdOf(rawCtx) === sidAtFire;
    ctx.compact({
      customInstructions: `Guard checkpoint (${why}). Keep: task goal, what is done, what is next, verification evidence (commands + outputs), open questions, exact file paths.`,
      onComplete: () => {
        if (stillHere()) injectSteering(rawCtx as { sessionManager?: { getSessionId?: () => string } }, checkpointSteer(why), "guard-checkpoint");
        try { ctx.ui?.notify?.(stillHere() ? `Guard checkpoint: session compacted (${why}).` : `Guard checkpoint: session changed, stale steer dropped (${why}).`, "info"); } catch { /* notify is best-effort */ }
      },
      // compaction failed => the honest order is the stop-order, never "continue from the summary"
      onError: (e: { message?: string }) => {
        if (stillHere()) injectSteering(rawCtx as { sessionManager?: { getSessionId?: () => string } }, undefined, "handoff");
        try { ctx.ui?.notify?.(`Guard checkpoint failed: ${e?.message ?? e}`, "error"); } catch { /* best-effort */ }
      },
    });
    return true;
  } catch { return false; }
}
const checkpointSteer = (why: string) =>
  `GUARD CHECKPOINT (${why}): the session was auto-compacted to cut per-request cost. Continue the assigned task from the summary; re-check state with a tool before relying on it. Do NOT write HANDOFF.md or call worker_done unless the task is verified done.`;
const sessionGuard = new Map<string, { compactCount?: number; compactedAt?: number; promptTok?: number; churnCapFired?: boolean; pendingCompact?: string; requests: number; costUsd: number; fired: Set<number | string>; costAtFirstFire: number; churnSteered: boolean; ctxSoft: boolean; ctxHard: boolean; }>();

// Discovery-ladder guard: the Code Mode rubric (AGENTS.md) bans raw sequential
// discovery — grep/find/read ladders and one-by-one MCP probes re-bill the full
// session context on every call. Warn when a session strings RAW_CALL_LIMIT raw
// calls in a row with no compliant call (codemode script, ctx_execute/ctx_batch,
// graph tools, saved script). Fires once per streak; a compliant call resets it.
const RAW_CALL_LIMIT = CFG.ladder?.rawCallLimit ?? 6;
const RAW_TOOLS = new Set(["bash", "read", "find", "grep", "ls", "cat", "rg", "glob", "grep_code"]);
const COMPLIANT_TOOLS = new Set(["codemode", "ctx_execute", "ctx_batch", "ctx_index", "search_graph", "search_code", "trace_path", "query_graph", "get_code_snippet", "run_saved_script", "edit", "write", "index_repository"]);
const MCP_RAW_RE = /^mcp(?!__codebase_memory_mcp)/; // sequential MCP probes = raw; codebase-memory graph = compliant
const ladderState = new Map<string, { streak: number; warned: boolean; firedSinceLastRow: boolean; polls: number; fires: number }>();

// Repeat-call dedupe (2026-11-29 item 3): mt2 paid 17 identical secret-guard
// denials and Dashorca retried blind edits 4x — identical (tool,args) repeats
// burn full context price to re-learn the same refusal. Count repeats per
// session; from the 4th identical call, steer ONCE per offending hash.
const repeatCalls = new Map<string, { count: number; steered: boolean }>();
// Identical-retry deny (P0.3, 2026-11-30): a tool call whose normalized input
// fingerprint matches the last FAILED call on the same tool is DENIED at the
// boundary. Byte-identical retries after failure never succeed (self-correction
// limits #60; mt2 2026-11-29) — the model must change the input or approach.
// Legit flake-retest: vary the command (e.g. --update) or use a fresh session.
function stableStringify(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v.trim());
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map(k => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(",")}}`;
}
const retryDeny = CFG.identicalRetry?.enabled !== false;
const lastFailedFp = new Map<string, string>(); // sid:tool -> fingerprint of last failed call
const pendingFp = new Map<string, string>();   // sid:tool -> fingerprint of the call in flight
const retryDenyStreak = new Map<string, number>(); // sid:tool -> consecutive identical-retry denials
// Verification-split (item 13): a long session whose recent calls are all
// test/build-shaped is the LangWatch pattern — split into a fresh verification
// session instead of compaction-recovery.
const verifyStreak = new Map<string, number>();
// Claim-checker (item 15): "tests pass / CI green" with no recent evidence
// tool (bash/ctx_execute in the last 120s) is flagged in the ledger.
const lastEvidence = new Map<string, number>();
// Stale-state (item 10, Fowler's "the world moves on while you wait"):
// HEAD at boot vs now; checked at most every 90s, costs one git rev-parse.
const headAtBoot = new Map<string, string>();
const lastHeadCheck = new Map<string, number>();
const failureStreak = new Map<string, Map<string, number>>();
const pendingNudge = new Map<string, string>(); // toolResult nudge -> surfaced on the next assistant ledger row
const VERIFY_RE = /\b(npm (run )?test|pytest|cargo test|go test|vitest|jest|playwright|tsc |--check|build|lint)\b/i;

export default function openRouterWorkspaceCost(pi: ExtensionAPI): void {
  bindSteerSender(pi); // the ONLY working steer path — event ctx lacks sendUserMessage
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
    // --- Identical-retry deny (P0.3) ---
    try {
      if (retryDeny) {
        const fp = `${name}:${stableStringify((event as { input?: unknown }).input ?? {})}`;
        const fk = `${sid}:${name}`;
        if (lastFailedFp.get(fk) === fp) {
          const n = (retryDenyStreak.get(fk) ?? 0) + 1;
          retryDenyStreak.set(fk, n);
          const stopAt = CFG.identicalRetry?.stopAt ?? 6;
          if (n >= stopAt) return { block: true, terminate: true, reason: `DOOM LOOP STOP: ${name} was denied ${n} times in a row with the same failing input. Stop calling it. Report the blocker to the user (what failed, what you tried) and wait.` };
          return { block: true, reason: `Identical-retry deny (P0.3, ${n}/${stopAt}): the previous call to ${name} with byte-identical input FAILED. Retrying the same input cannot succeed — change the arguments or the approach, or record the blocker. (Flaky retests: vary the command, e.g. --update, or verify in a fresh session.)` };
        }
        retryDenyStreak.delete(fk);
        pendingFp.set(fk, fp);
      }
    } catch { /* retry-deny must never break the call */ }
    const isGraphCall = name.startsWith("mcp__codebase_memory_mcp") || COMPLIANT_TOOLS.has(name);
    const isMcpProbe = /^mcp/.test(name) && !isGraphCall; // sequential MCP probes = raw fan-out
    const l = ladderState.get(sid) ?? { streak: 0, warned: false, firedSinceLastRow: false, polls: 0, fires: 0 };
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
    // Held-turn guard (2026-11-30 ruling, caught live): `sleep N` detection
    // missed the other shape — LONG TIMEOUTS + poll loops (timeout 590, while
    // ! marker; sleep). Any bash/ctx_execute call that can hold the turn
    // >120s gets the same warning as sleep-poll: launch detached + exit-marker
    // wait inside ONE ctx script, or end the turn.
    if (name === "bash" || name === "ctx_execute") {
      const longHold =
        /\btimeout\s+(?:[2-9]\d\d|\d{4,})\b/.test(bashCmd) || // timeout >= 200s
        /while[^\n]{0,40}(sleep|marker|done)/.test(bashCmd) ||
        /\bsleep\s+([3-9]\d|\d{3,})\b/.test(bashCmd) || // sleep >=30s holds the turn too (2026-12-06, example-app worker)
        (name === "ctx_execute" && Number((event as { input?: { timeoutMs?: number } }).input?.timeoutMs ?? 0) > 120_000);
      if (longHold) {
        // 2026-11-30 final ruling: warnings don't hold. The violation is now
        // BLOCKED at the boundary — HELD_TURN_ALLOW=1 is the only override
        // (legit long CI waits), logged when used.
        if (process.env.HELD_TURN_ALLOW === "1") {
          try { appendFileSync(join(homedir(), ".pi", "agent", "held-turn-allow.log"), `${new Date().toISOString()} ${name}: ${bashCmd.slice(0, 80)}\n`); } catch {}
        } else if (name === "ctx_execute") {
          return { block: true, reason: "Held-turn guard: this ctx_execute can block >120s (timeoutMs > 120000). Use run_saved_script(name='wait-for-job', args={cmd, timeoutS}) — it implements the sanctioned detached+marker pattern in one call — or pass HELD_TURN_ALLOW=1 for a justified long wait." };
        } else if (/\bsleep\s+([3-9]\d|\d{3,})\b/.test(bashCmd)) {
          // 2026-12-06 (example-app worker): bash was toast-only, so the worker
          // routed around blocked ctx_execute calls into `bash … sleep 150`.
          // A bash sleep >=30s holds the turn just the same — block it too.
          return { block: true, reason: "Held-turn guard: this bash holds the turn >120s (sleep >=30s). Use run_saved_script(name='wait-for-job', args={cmd, timeoutS}) — it implements the sanctioned detached+marker pattern in one call — or pass HELD_TURN_ALLOW=1 for a justified long wait." };
        } else {
          l.firedSinceLastRow = true;
          ctx.ui.notify(`Held turn detected: bash with timeout/poll can block >120s. Detach the job, end the turn, check the marker once later.`, "warning");
        }
      }
    }
    if (/\bsleep\s+\d/.test(bashCmd)) {
      l.polls += 1;
      // 2026-11-29 ruling (12:35 orca-watcher autopsy): the one-time warning did
      // not stop the poller — it kept holding the turn for 3+ minutes. Warn on
      // the 2nd poll, then RE-STEER on every 3rd poll after that so a persistent
      // poller cannot tune the warning out.
      const firstFire = l.polls >= 2 && !l.warned;
      const repeatEscalation = l.warned && l.polls % 3 === 0;
      if (firstFire || repeatEscalation) {
        if (firstFire) l.warned = true;
        l.firedSinceLastRow = true;
        const msg = firstFire
          ? `Sleep-poll detected (${l.polls} sleep-waits in bash). Never hold a model turn while a background job runs — one ctx_execute waits for the job's exit markers INSIDE the script and prints only the final summary.`
          : `Sleep-poll AGAIN (${l.polls} sleep-waits total this session, warning already issued). You ignored the rule. Stop the polling turn NOW: start the job, then use ONE ctx_execute that waits for the exit markers inside the script and prints only the final summary.`;
        ctx.ui.notify(msg, "warning");
        // 2026-11-29 evidence: the 12:35 INTERACTIVE session got 4 toasts and kept
        // polling until 15:03 — toasts don't stop pollers. Steer every session.
        injectSteering(ctx, SLEEP_STEER); // specific text both modes — stop polling, not the task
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
      // 2026-11-29 test evidence: warn-once-per-streak let a 12-echo streak fire
      // only ONCE — toasts re-arm only via compliant calls, which a raw grind
      // never produces. Re-fire every RAW_CALL_LIMIT raw calls in the streak.
      if (l.streak >= RAW_CALL_LIMIT && (l.streak % RAW_CALL_LIMIT === 0 || !l.warned)) {
        l.warned = true;
        l.fires = (l.fires ?? 0) + 1;
        l.firedSinceLastRow = true; // consumed by the next ASSISTANT message_end → ledger row
        ctx.ui.notify(
          `Discovery ladder: ${l.streak} raw calls in a row. Per the Code Mode rubric: structural lookups go through the codebase-memory graph first; bulk fan-outs go in ONE codemode/ctx script (Promise.allSettled, filtered output, <20 lines returned).`,
          "warning",
        );
        if (isUnattended()) {
          // 2026-12-07: unattended ladder fires used the HANDOFF stop-order —
          // a fresh worker died after 6 raw calls (session 01a24f2a). Coach,
          // don't stop: only marathon/churn caps demand a handoff.
          injectSteering(ctx, LADDER_STEER);
        } else if (l.fires >= 2) {
          // 2026-11-29 evidence: interactive sessions fire the ladder toast 13–28x
          // (bbipharma/impeccable/Dashorca) and keep laddering — the 2nd fire steers.
          injectSteering(ctx, LADDER_STEER);
        }
      }
      ladderState.set(sid, l);
    }
    // --- Repeat-call dedupe (item 3) ---
    try {
      const rkey = `${name}:${JSON.stringify((event as { input?: unknown }).input ?? {}).slice(0, 300)}`;
      const r = repeatCalls.get(rkey) ?? { count: 0, steered: false };
      r.count += 1;
      repeatCalls.set(rkey, r);
      if (r.count >= 4 && !r.steered) {
        r.steered = true;
        repeatCalls.set(rkey, r);
        const msg = `Repeated identical call (${r.count}x: ${name}). The same (tool,arguments) pair keeps returning the same result — stop retrying blind. Read the actual refusal/error, change the approach, or record the blocker.`;
        ctx.ui.notify(`Repeat-call loop: ${r.count}x ${name}`, "warning");
        injectSteering(ctx, msg); // specific text in both modes — HANDOFF stop-order is for marathon/churn only
      }
    } catch { /* dedupe must never break the call */ }
    // --- Verification-split (item 13) + evidence tracking (item 15) ---
    if (name === "bash" || name === "ctx_execute") {
      lastEvidence.set(sid, Date.now());
      const v = (verifyStreak.get(sid) ?? 0) + 1;
      verifyStreak.set(sid, (VERIFY_RE.test(bashCmd) || name === "ctx_execute") ? v : 0);
    } else {
      verifyStreak.set(sid, 0);
    }
    if ((verifyStreak.get(sid) ?? 0) >= 10 && (sessionGuard.get(sid)?.requests ?? 0) > 50) {
      verifyStreak.set(sid, 0); // once per crossing
      ctx.ui.notify("Verification streak: 10 test/build calls in a long session. Split verification into a fresh short session (handoff + ctx_search resume) — compaction recovery costs ~55 degraded steps.", "warning");
      injectSteering(ctx, "GUARD STEER (verification split): write the handoff, end this session, and run the remaining verification in a fresh short session resuming via ctx_search.");
    }
    // --- Stale-state / world-moved-on (item 10) ---
    try {
      const now = Date.now();
      if (now - (lastHeadCheck.get(sid) ?? 0) > 90_000) {
        lastHeadCheck.set(sid, now);
        let head = "";
        try { head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ctx.cwd, timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { /* not a repo */ }
        if (head) {
          const boot = headAtBoot.get(sid);
          if (!boot) headAtBoot.set(sid, head);
          else if (boot !== head) {
            headAtBoot.set(sid, head);
            ctx.ui.notify(`Worktree HEAD changed since session start (${boot.slice(0, 7)} → ${head.slice(0, 7)}) — the world moved on mid-session. Re-verify assumptions before acting on earlier reads.`, "warning");
          }
        }
      }
    } catch { /* stale-state must never break the call */ }
  });

  pi.on("message_end", async (event, ctx) => {
    // Failed-streak nudge (item: retrieval nudge) runs on toolResult rows —
    // BEFORE the assistant gate below (which returns for non-assistant rows).
    if (event.message?.role === "toolResult") {
      try { appendFileSync("/tmp/mr-debug.log", `${event.message.role} err=${event.message.isError} name=${event.message.toolName}\n`); } catch {}
      try {
        const sid3 = ctx.sessionManager.getSessionId();
        const name3 = event.message.toolName ?? "?";
        // P0.3 fingerprint arming: a failed call marks its fingerprint; a
        // successful call clears it (dedupe steering handles repeat-after-success).
        const fk3 = `${sid3}:${name3}`;
        if (event.message.isError) {
          const pf = pendingFp.get(fk3);
          if (pf) lastFailedFp.set(fk3, pf);
        } else { lastFailedFp.delete(fk3); retryDenyStreak.delete(fk3); }
        const streak = (failureStreak.get(sid3) ?? new Map());
        const n = event.message.isError ? ((streak.get(name3) ?? 0) + 1) : 0;
        streak.set(name3, n);
        failureStreak.set(sid3, streak);
        if (n === 3) {
          pendingNudge.set(sid3, name3);
          ctx.ui.notify(`3 consecutive failures on ${name3} — STOP iterating blind. One ctx_search (or orca search) over the indexed sessions first: the working form is likely in a previous session. Then persist it in hints/.`, "warning");
          injectSteering(ctx, `GUARD STEER (failed streak): you have failed ${name3} three times in a row with different inputs — blind iteration is the most expensive loop there is. Run ONE ctx_search over indexed sessions for the working form (previous sessions solved this exact class), apply it, and record the pattern in skills/code-mode-saved/hints/. Only then continue.`);
        }
      } catch { /* nudge must never break the result */ }
      return; // toolResult rows produce no ledger rows
    }
    if (event.message?.role !== "assistant" || ctx.model?.provider !== "openrouter") return;
    // 2026-11-29 root cause (ladder-debug.log evidence): message_end fires for
    // user/assistant/toolResult messages, but rows are written only for
    // assistant messages. The ladder fire happens during tool execution, so
    // the flag was consumed by the toolResult message_end, which returns
    // before append — the marker never reached any row. Consume it here, only
    // when a row is actually about to be written.
    let ladderFired = false;
    let costAtFire: number | undefined;
    let primeCostAtFire: number | undefined;
    let unverifiedClaim = false;
    let failureNudged = false;
    let nudgedTool: string | undefined;
    let churnSteered = false;
    const lState = ladderState.get(ctx.sessionManager.getSessionId());
    if (lState?.firedSinceLastRow) {
      ladderFired = true;
      lState.firedSinceLastRow = false;
    }
    let guardFired: number | undefined;
    if (event.message?.role === "assistant") {
      const sid = ctx.sessionManager.getSessionId();
      // Claim-checker (item 15): success claims need a recent evidence tool.
      const now = Date.now();
      const textParts = Array.isArray(event.message.content) ? event.message.content.filter((p: { type?: string }) => p.type === "text") : [];
      const claim = textParts.some((p: { text?: string }) => /\b(all )?(tests?|checks?|suite) (pass|passed|green|passing)|\bCI is green\b|\bverified working\b/i.test(p.text ?? ""));
      if (claim && now - (lastEvidence.get(sid) ?? 0) > 120_000) {
        ctx.ui.notify("Success claim without recent evidence: the text asserts tests/CI pass but no bash/ctx_execute ran in the last 120s. Record the exact command and output, or drop the claim (agent-discipline rule 4).", "warning");
        unverifiedClaim = true;
      }
      if (textParts.length) {
        const sawEvidence = textParts.some((p: { text?: string }) => /exit 0|passed|OK|✓|green/i.test(p.text ?? ""));
        if (sawEvidence) lastEvidence.set(sid, now);
      }
      const g = sessionGuard.get(sid) ?? { requests: 0, costUsd: 0, fired: new Set<string>(), costAtFirstFire: 0, churnSteered: false, ctxSoft: false, ctxHard: false };
      nudgedTool = pendingNudge.get(sid);
      g.requests += 1;
      g.costUsd += event.message.usage?.cost?.total ?? 0;
      { const pu = (event.message.usage ?? {}) as Record<string, number>; const ctxN = (pu.input ?? 0) + (pu.cacheRead ?? 0) + (pu.cacheWrite ?? 0);
        // 2026-12-14: ledger sim - at 2x with no floor the cap fired at a median $0.28 / 43k avg context. Re-sends of a
        // small context are cheap and compaction cannot save money there, so only count requests >= minContextTokens.
        if (ctxN >= (CFG.cost?.churn?.minContextTokens ?? 100_000)) g.promptTok = (g.promptTok ?? 0) + ctxN; }
      // R-010 v2: window-relative guards. Static $/request rungs are FALLBACK only (no window or no usage data).
      const winTok = (ctx.model as { contextWindow?: number } | undefined)?.contextWindow;
      const windowKnown = typeof winTok === "number" && winTok > 0;
      const staticActive = !(CFG.cost?.staticThresholdsMode === "fallback" && windowKnown && (g.promptTok ?? 0) > 0);
      sessionGuard.set(sid, g);
      if (nudgedTool) pendingNudge.delete(sid);
      const premium = PRIME_MODELS.test(ctx.model?.id ?? "");
      const thresholds = isUnattended()
        ? (premium ? PREMIUM_UNATTENDED_THRESHOLDS : UNATTENDED_THRESHOLDS)
        : MARATHON_THRESHOLDS;
      (staticActive ? thresholds : []).forEach((t, i) => {
        if (g.fired.has(i)) return;
        // 2026-12-09 (example-app autopsy, session 01a25c66): the request rung
        // fired the HANDOFF stop-order at $0.18 / 24min on glm-5.3-flash — 114
        // requests at ~$0.002 each crossed `requests >= 100` while spend was
        // nowhere near the $1.50 the rung was calibrated for. Request counts
        // exist to catch sessions where cost is UNKNOWN; when cost is actually
        // reported, the costUsd rung governs alone.
        const costKnown = g.costUsd > 0;
        if (g.costUsd >= t.costUsd || (g.requests >= t.requests && !costKnown)) {
          g.fired.add(i);
          guardFired = g.requests;
          costAtFire = g.costUsd; // guard-effectiveness metric: spend AFTER this is churn
          if (i === 0 && !g.costAtFirstFire) g.costAtFirstFire = g.costUsd;
          // 2026-12-09: the toast said "Marathon session: N requests, $X spent"
          // even for unattended fires and even when only the request rung fired —
          // say which cap tripped and why, so the fallback is visible, not silent.
          const kind = isUnattended() ? "Unattended session" : "Marathon session";
          const why = g.costUsd >= t.costUsd
            ? `$${g.costUsd.toFixed(2)} spent (cap $${t.costUsd.toFixed(2)})`
            : `${g.requests} requests with NO cost data (cap ${t.requests})`;
          ctx.ui.notify(
            `${kind} cap: ${why}. ` +
            `Context re-sends on every request — compact (/compact), hand off, or split the task.`,
            t.level,
          );
          // toast is invisible to an unattended session; autoCompact steers on the FACT of
          // compaction (onComplete) and falls back to the stop-order itself (onError).
          if (isUnattended() && !autoCompact(ctx, g, why)) injectSteering(ctx);
        }
      });
      // Churn cap (R-010 v2): sum of prompt tokens re-sent / contextWindow. Model- and price-independent.
      if (windowKnown && !g.churnCapFired) {
        const factor = (isUnattended() ? CFG.cost?.churn?.unattended : CFG.cost?.churn?.attended) ?? (isUnattended() ? 4 : 8);
        const eq = (g.promptTok ?? 0) / (winTok as number);
        // cooldown DEFERS the fire (retry next request); it must not escalate to the stop-order
        const coolingDown = g.compactedAt !== undefined && g.requests - g.compactedAt < CHECKPOINT_COOLDOWN_REQUESTS;
        if (eq >= factor && !coolingDown) {
          g.churnCapFired = true; g.fired.add(0);
          guardFired = g.requests; costAtFire = g.costUsd;
          if (!g.costAtFirstFire) g.costAtFirstFire = g.costUsd;
          const why = `${eq.toFixed(1)} window-equivalents of prompt tokens re-sent (cap ${factor}x)`;
          ctx.ui.notify(`Churn cap: ${why}. Context re-sends on every request - compact (/compact), hand off, or split the task.`, "warning");
          if (isUnattended() && !autoCompact(ctx, g, why)) injectSteering(ctx);
        }
      }
      // --- Context-budget guard (PLAN sec 1A): with cache-reads at ~0.1x,
      // cost per request grows with session context length; the 1M window
      // never triggers auto-compaction, so sessions grow to 400-800k tokens.
      // Steer once at soft (checkpoint soon), once at hard (checkpoint now).
      // Steer-only - never blocks.
      const u = (event.message.usage ?? {}) as Record<string, number>;
      const ctxLen = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
      const ABS_SOFT = CFG.cost?.contextBudgetSoft ?? 250_000;
      const ABS_HARD = CFG.cost?.contextBudgetHard ?? 400_000;
      // window known: min(window ratio, absolute) - cost/request grows with context regardless of window size
      const CTX_SOFT = windowKnown ? Math.min(ABS_SOFT, Math.round((winTok as number) * (CFG.cost?.contextUtilization?.soft ?? 0.65))) : ABS_SOFT;
      const CTX_HARD = windowKnown ? Math.min(ABS_HARD, Math.round((winTok as number) * (CFG.cost?.contextUtilization?.hard ?? 0.85))) : ABS_HARD;
      const ctxTag = windowKnown ? `${Math.round((100 * ctxLen) / (winTok as number))}% of window` : "absolute budget";
      if (ctxLen >= CTX_SOFT) {
        const kb = Math.round(ctxLen / 1000);
        if (ctxLen >= CTX_HARD && !g.ctxHard) {
          g.ctxHard = true;
          ctx.ui.notify(`Context budget: ${kb}k tokens (${ctxTag}) - every request re-bills all of it. Checkpoint now: /compact or HANDOFF.md + commit.`, "warning");
          const hardWhy = `context ${kb}k`;
          if (!autoCompact(ctx, g, hardWhy)) injectSteering(ctx, "GUARD STEER (ctx budget hard): session context is >400k tokens - every request now re-bills all of it. Checkpoint NOW: finish the current step, then /compact (single-thread work) or write HANDOFF.md + commit and end the session (task boundary) - a fresh session resumes from it. Do not start new investigation threads in this session.");
        } else if (ctxLen >= CTX_SOFT && !g.ctxSoft) {
          g.ctxSoft = true;
          ctx.ui.notify(`Context budget: ${kb}k tokens (${ctxTag}) - plan to /compact or checkpoint soon.`, "warning");
          const softWhy = `context ${kb}k`;
          if (isUnattended() && !autoCompact(ctx, g, softWhy)) injectSteering(ctx, "GUARD STEER (ctx budget soft): context >250k - finish the current step, then /compact or checkpoint. Keep batches small.");
        }
      }
      // Churn detector (item 9): spend AFTER the first marathon fire is churn the
      // guard failed to prevent — mt4 crossed $1 at fire and ended at $4.17.
      if (g.fired.size > 0 && g.fired.has(0)) {
        const afterFire = g.costUsd - (g.costAtFirstFire ?? g.costUsd);
        // B (2026-12-14): a declared task budget (PI_TASK_BUDGET_USD, set by the coordinator in the worker
        // spec) replaces the $0.75 post-checkpoint stop-order: stop only when the budget is spent.
        const budget = Number(process.env.PI_TASK_BUDGET_USD) || 0;
        if ((budget > 0 ? g.costUsd >= budget : afterFire > 0.75) && !g.churnSteered) {
          g.churnSteered = true;
          churnSteered = true;
          const msg = `${budget > 0 ? `BUDGET: $${g.costUsd.toFixed(2)} of the declared $${budget.toFixed(2)} task budget is spent.` : `CHURN: $${afterFire.toFixed(2)} spent since the marathon guard fired.`} Do not keep working in this session: compact NOW, or write HANDOFF.md (state + evidence + next steps), commit it, and stop. A fresh session resumes from the artifacts.`;
          ctx.ui.notify(`Churn detected: $${afterFire.toFixed(2)} spent after guard fire`, "warning");
          injectSteering(ctx, isUnattended() && budget <= 0 ? undefined : msg);
        }
      }
      // Prime-tier cost guard: expensive model on a long session = mis-selected tier.
      if (
        PRIME_MODELS.test(ctx.model?.id ?? "") &&
        g.costUsd >= PRIME_COST_WARN &&
        !g.fired.has("prime")
      ) {
        g.fired.add("prime");
        guardFired = g.requests;
        primeCostAtFire = g.costUsd;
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
            } catch (error) {
              // Item 19: silent guard failures are how broken guards survive for
              // weeks. Log one zero-token ledger row; ledger_audit excludes these.
              append({ schema: 1, guardError: `setModel failed: ${(error as Error).message.slice(0, 120)}`, timestamp: new Date().toISOString(), workspace: projectName(ctx.cwd), sessionId: ctx.sessionManager.getSessionId(), model: ctx.model.id, costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
            }
          }
          injectSteering(ctx,
            `GUARD ACTED: this session was on ${ctx.model.id} and crossed $${PRIME_COST_WARN.toFixed(2)}. ` +
            `Switched to ${FLASH_MODEL.id} (OpenRouter flash tier). Continue on flash; escalate to a premium tier ONLY if flash fails a check.`,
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
      ...(costAtFire !== undefined ? { costAtFire: Math.round(costAtFire * 1000) / 1000 } : {}),
      ...(primeCostAtFire !== undefined ? { primeCostAtFire: Math.round(primeCostAtFire * 1000) / 1000 } : {}),
      ...(unverifiedClaim ? { unverifiedClaim: true } : {}),
      ...(nudgedTool ? { failureNudged: true, failureNudgeTool: nudgedTool } : {}),
      ...(churnSteered ? { churnSteered: true } : {}),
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

  // Deferred checkpoint: compaction requested while busy runs once Pi is idle.
  pi.on("agent_settled", (_event, ctx) => {
    try {
      const sid = sessionIdOf(ctx);
      const g = sessionGuard.get(sid);
      const why = g?.pendingCompact;
      if (!g || !why) return;
      g.pendingCompact = undefined;
      autoCompact(ctx, g, why);
    } catch { /* deferred compaction must never break settle */ }
  });
}
