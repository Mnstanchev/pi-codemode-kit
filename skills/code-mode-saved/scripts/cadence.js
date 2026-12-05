// @options: {"timeout_ms": 30000}
// @description P4 cadence checker: prints which periodic harness duties are due.
// State of last runs lives in ~/.pi/agent/cadence/*.json (per-check last-run ts).
// Checks (PLAN P4 + v2): per-model-switch calibration (ConfidenceBench/BenchAudit/
// METR horizon), monthly leaderboard delta + guard rotation + Collusion/Orbit
// updates, weekly distilled-rule review, quarterly cross-checks (practitioner
// canon, industry), memory-humility refresh (2.4 ≤90d), fault-injection recall
// (v2.3 ≤14d). Returns the DUE list; each entry is checkable by a human.
// ARGS: { mark?: "<checkId>" } (record checkId as run-now, after actually doing it)
// @tools: ctx_execute (shell)
const shell = (cmd, t) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: t ?? 30000, intent: "cadence check" });
const cadence = [
  { id: "model-switch-calibration", periodDays: 0, every: "per model switch", desc: "ConfidenceBench + BenchAudit contamination + METR horizon delta (before trusting a model switch)" },
  { id: "leaderboard-delta", periodDays: 30, desc: "Terminal-Bench/METR leaderboard delta + guard rotation (1.1 excluded) + Collusion/Orbit benchmarks (#95, #101, #102)" },
  { id: "distilled-rule-review", periodDays: 7, desc: "fatigue-budgeted review of auto-distilled ruling proposals (2.2 queue)" },
  { id: "memory-humility", periodDays: 90, desc: "rerun memory_humility.js — memory layer must beat naive retrieval (2.4)" },
  { id: "fault-injection-recall", periodDays: 14, desc: "rerun fault_inject.js — detection recall ≥80% (1.11 KPI)" },
  { id: "canon-cross-check", periodDays: 90, desc: "practitioner canon + industry benchmarks cross-check (L, Y clusters)" },
];
const lastRuns = String(await shell(`cat /Users/stanchito/.pi/agent/cadence/*.json 2>/dev/null; echo`));
const state = {};
for (const l of lastRuns.split("\n")) { const s = l.indexOf("{"); if (s >= 0) try { const j = JSON.parse(l.slice(l.lastIndexOf("{"))); state[j.check] = new Date(j.ts).getTime(); } catch { /* ignore */ } }
const now = Date.now();
if (ARGS.mark) {
  await shell(`mkdir -p /Users/stanchito/.pi/agent/cadence && echo ${JSON.stringify(JSON.stringify({ check: ARGS.mark, ts: new Date().toISOString() }))} > /Users/stanchito/.pi/agent/cadence/${ARGS.mark}.json`, 10000);
  return { marked: ARGS.mark, nextDueDays: cadence.find((c) => c.id === ARGS.mark)?.periodDays ?? null };
}
const due = cadence.filter((c) => {
  const last = state[c.id];
  if (c.periodDays === 0) return true; // per-event: always shown
  return !last || now - last > c.periodDays * 864e5;
}).map((c) => ({ check: c.id, every: c.every ?? `${c.periodDays}d`, desc: c.desc, lastRun: state[c.id] ? new Date(state[c.id]).toISOString().slice(0, 10) : "never" }));
return { dueNow: due, healthy: cadence.filter((c) => !due.find((d) => d.check === c.id)).map((c) => c.id) };
