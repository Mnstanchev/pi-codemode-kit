#!/usr/bin/env node
// cost-per-task — CATES-style economics from the usage ledger (2026-11-29
// items 5/24/27). Groups ledger rows per session, joins outcomes.json when
// present, and prints cost per ACCEPTED task with honest-unknown semantics:
// unknown is null, never zero. outcomes.json (optional):
//   [{ "sessionId": "<id>", "outcome": "accepted|abandoned|retried" }]
// Sources: ~/.pi/openrouter-workspace-cost/usage.jsonl (zero-token rows
// excluded), or `orca orchestration runs --json > outcomes.json`.
const fs = require("fs"), path = require("path");
const ledger = path.join(process.env.HOME, ".pi/openrouter-workspace-cost/usage.jsonl");
const outPath = process.argv[2];
const rows = fs.readFileSync(ledger, "utf8").split("\n").filter(Boolean)
  .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  .filter(r => (r.tokens?.total ?? 0) > 0);
const bySession = new Map();
for (const r of rows) {
  const s = bySession.get(r.sessionId) ?? { cost: 0, reqs: 0, model: r.model, ws: r.workspace };
  s.cost += r.costUsd ?? 0; s.reqs += 1; bySession.set(r.sessionId, s);
}
let outcomes = null;
if (outPath && fs.existsSync(outPath)) {
  try { outcomes = new Map(JSON.parse(fs.readFileSync(outPath, "utf8")).map(o => [o.sessionId, o.outcome])); } catch { console.error("bad outcomes file — ignoring"); }
}
const sessions = [...bySession.entries()].map(([id, s]) => ({ id, ...s, outcome: outcomes ? (outcomes.get(id) ?? "unknown") : "not-tracked" }));
const accepted = sessions.filter(s => s.outcome === "accepted");
const totalCost = sessions.reduce((a, s) => a + s.cost, 0);
console.log(`sessions=${sessions.length} totalCost=$${totalCost.toFixed(2)}`);
if (outcomes) {
  const attempted = sessions.length;
  const allCounted = sessions.every(s => s.outcome !== "unknown");
  const accCost = accepted.reduce((a, s) => a + s.cost, 0);
  if (!allCounted || accepted.length === 0) {
    console.log(`costPerAcceptedTask=null (unknown: ${allCounted ? "no accepted tasks" : "not all attempts counted"} — CATES: unknown is never zero)`);
  } else {
    console.log(`costPerAcceptedTask=$${(accCost / accepted.length).toFixed(4)} accepted=${accepted.length}/${attempted} (attempts incl. abandoned+retried: $${totalCost.toFixed(2)})`);
  }
  const byOutcome = {};
  for (const s of sessions) byOutcome[s.outcome] = (byOutcome[s.outcome] ?? 0) + 1;
  console.log("outcomes:", JSON.stringify(byOutcome));
} else {
  console.log("costPerAcceptedTask=null (no outcomes.json — pass a path; without outcomes, cost/task is unknowable by CATES semantics)");
  const top = sessions.sort((a, b) => b.cost - a.cost).slice(0, 8);
  for (const s of top) console.log(`  $${s.cost.toFixed(3)} reqs=${s.reqs} ${s.model.split("/").pop()} ${s.ws} ${s.id.slice(0, 8)}`);
}
// iFood benchmark (OpenAI customer story, 2026-11-24): $0.04 avg inference per run.
console.log("benchmark: iFood $0.04/run (25k runs, 15k repos) — compare per WORKER session, not interactive sessions");
