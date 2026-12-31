// Guard configuration, constants and pure helpers for openrouter-workspace-cost.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { deliverSteer } from "../steer.ts";

export type Usage = {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  totalTokens?: number;
  cost?: { total?: number; input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
};

// PI_LEDGER_DIR: tests must never write fake sessions into the real cost ledger (2026-12-14: they did)
export const ledgerDirectory = process.env.PI_LEDGER_DIR || join(homedir(), ".pi", "openrouter-workspace-cost");
export const ledgerPath = join(ledgerDirectory, "usage.jsonl");
export const projectName = (cwd: string) => basename(resolve(cwd)) || "workspace";

export function append(row: Record<string, unknown>) {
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
export type Threshold = { requests: number; costUsd: number; level?: string };
export type HarnessConfig = {
  cost?: { staticThresholdsMode?: string; churn?: { attended?: number; unattended?: number; minContextTokens?: number }; contextUtilization?: { soft?: number; hard?: number }; contextBudgetSoft?: number; contextBudgetHard?: number; marathon?: Threshold[]; unattended?: Threshold[]; premiumUnattended?: Threshold[]; primeWarnUsd?: number; flashModel?: { provider: string; id: string } };
  identicalRetry?: { enabled?: boolean; stopAt?: number };
  ladder?: { rawCallLimit?: number };
};
export let CFG: HarnessConfig = {};
try { CFG = JSON.parse(readFileSync(join(homedir(), ".pi", "agent", "CONFIG-harness.json"), "utf8")) as HarnessConfig; } catch { /* missing config = defaults */ }
export const MARATHON_THRESHOLDS: Threshold[] = CFG.cost?.marathon ?? [
  { requests: 150, costUsd: 2.0 },
  { requests: 300, costUsd: 5.0 },
];
// Tighter caps for unattended Orca sessions (workers/coordinators): no human
// will read a toast, so the guard must act. Fires the steering injection below.
export const UNATTENDED_THRESHOLDS: Threshold[] = CFG.cost?.unattended ?? [
  { requests: 100, costUsd: 1.5 },
  { requests: 200, costUsd: 3.0 },
];
// Prime is 11x flash — a session that keeps burning prime past this cost has
// almost certainly mis-selected the model tier. In unattended sessions the
// guard ACTS: switches the session to the flash tier on OpenRouter (pi.setModel)
// and steers the model. OpenRouter ids: z-ai/glm-5.3-flash (default cheap tier).
// PRIME_GUARD_WARN_USD overrides the threshold — acceptance tests only.
export const PRIME_COST_WARN = Number(process.env.PRIME_GUARD_WARN_USD) || CFG.cost?.primeWarnUsd || 1.0;
export const PRIME_MODELS = /prime|opus|claude-4-1|gpt-5/;
export const FLASH_MODEL = CFG.cost?.flashModel ?? { provider: "openrouter", id: "z-ai/glm-5.3-flash" };
// Model-aware marathon caps: flash can run long (cheap), premium tiers stop
// much earlier. Cost thresholds are the same ordering; requests scaled by tier.
export const PREMIUM_UNATTENDED_THRESHOLDS: Threshold[] = CFG.cost?.premiumUnattended ?? [
  { requests: 60, costUsd: 0.75 },
  { requests: 120, costUsd: 1.5 },
];
export const isUnattended = () =>
  typeof process !== "undefined" &&
  !!(process.env.ORCA_PANE_KEY || process.env.ORCA_TERMINAL_HANDLE || process.env.ORCA_DISPATCH_ID);

export const HANDOFF_INSTRUCTION =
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
export function injectSteering(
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
// 2026-12-09 (example-app.bg worker autopsy): glm-flash read the ladder steer 4x
// across two sessions and kept stacking raw calls — the steer demanded a
// behavior change without showing the working form. Now it carries the exact
// copy-paste shape and the saved scripts that already implement it.
export const LADDER_STEER =
  "GUARD STEER (discovery ladder, again): you keep stacking raw bash/read/grep calls. " +
  "Working form — ONE call: `await tools.ctx_execute({language:'shell', code:/* all lookups here */, intent:'…'})`, " +
  "or run_saved_script(name='read_files', args={paths:[…]}) for plain reads, " +
  "or search_graph for structural lookups. Multi-part: Promise.allSettled, print <20 lines. " +
  "Copy a tested skeleton from the code-mode-recipes skill. Continue the task — next streak costs a turn.";
// 2026-12-09 (example-app.bg worker autopsy): the sleep-poll steer described the
// pattern abstractly; glm-flash then hand-rolled broken detached wrappers for
// ~4 minutes and lost one aborted turn. The sanctioned pattern already exists
// as a saved script — name it so any model can comply in one call.
export const SLEEP_STEER =
  "GUARD STEER (sleep-poll): you are holding a model turn while a background job runs. " +
  "Do NOT hand-roll a wrapper. Call run_saved_script(name='wait-for-job', args={cmd:'<your command>', timeoutS:600}) — " +
  "it launches detached, waits inside the subprocess, and returns only the final summary.";
// Decision A (2026-12-14): a cost/context fire is a CHECKPOINT, not a stop. Per-request cost
// grows ~7x from request 0 to 700 (ledger), so the guard compacts the session itself and the
// task continues from a small context. No model compliance needed. Fallback (no ctx.compact,
// or cooldown): the old HANDOFF stop-order. Attended sessions only auto-compact at ctx hard.
export const CHECKPOINT_COOLDOWN_REQUESTS = 25;
export const MAX_AUTO_COMPACTS = 3;
