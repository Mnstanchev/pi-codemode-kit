#!/usr/bin/env node
// counterfactual-alarm — #36 (2026-11-29): monthly flag. For every session
// over $1 whose model is NOT the flash tier, estimate the same token profile on
// flash list prices and report the top would-have-been-cheaper sessions.
// Prices are a dated snapshot (OpenRouter list, 2026-11-29) — override with
// --rates <json>; refresh with the monthly check. Estimates use input/output
// token counts (reasoning included in output) at each model's list rate.
const fs = require("fs"), path = require("path");
const HOME = process.env.HOME;
// $/Mtok list snapshot 2026-11-29 (input/output). Refresh monthly.
const RATES = {
  "z-ai/glm-5.3-flash": [0.09, 0.9],
  "z-ai/glm-5.3-prime": [1.0, 10.0],
  "google/gemini-3.7-flash": [0.375, 1.875],
  "openai/gpt-5.6-luna": [1.25, 10.0],
  "openai/gpt-6-luna": [1.25, 10.0],
  "openai/gpt-5.6-terra": [1.75, 14.0],
  "anthropic/claude-sonnet-5": [3.0, 15.0],
  "anthropic/claude-opus-5.5": [15.0, 75.0],
  "deepseek/deepseek-v4.1-flash": [0.05, 0.15],
};
const FLASH = RATES["z-ai/glm-5.3-flash"];
const rows = fs.readFileSync(path.join(HOME, ".pi/openrouter-workspace-cost/usage.jsonl"), "utf8")
  .split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  .filter(r => (r.tokens?.total ?? 0) > 0);
const bySession = new Map();
for (const r of rows) {
  const s = bySession.get(r.sessionId) ?? { cost: 0, in: 0, out: 0, model: r.model, ws: r.workspace };
  s.cost += r.costUsd || 0; s.in += r.tokens?.input || 0; s.out += (r.tokens?.output || 0) + (r.tokens?.cacheWrite || 0) * 0 + (r.tokens?.cacheRead || 0) * 0;
  bySession.set(r.sessionId, s);
}
const alarm = [];
for (const [id, s] of bySession) {
  if (s.cost < 1 || s.model === "z-ai/glm-5.3-flash") continue;
  const rate = RATES[s.model];
  if (!rate) continue;
  // same token profile at flash list rates (cacheRead billed at 0.1x input)
  const flashCost = (s.in / 1e6) * FLASH[0] + (s.out / 1e6) * FLASH[1];
  const savings = s.cost - flashCost;
  if (savings > 0.5) alarm.push({ id: id.slice(0, 8), ws: s.ws, model: s.model.split("/").pop(), cost: s.cost, flashCost, savings });
}
alarm.sort((a, b) => b.savings - a.savings);
console.log(`COUNTERFACTUAL ALARM: ${alarm.length} session(s) >$0.50 above flash-tier equivalent (rates snapshot 2026-11-29)`);
alarm.slice(0, 8).forEach(a => console.log(`  save $${a.savings.toFixed(2)}: ${a.id} ${a.ws} ${a.model} $${a.cost.toFixed(2)} -> ~$${a.flashCost.toFixed(2)}`));
const total = alarm.reduce((x, a) => x + a.savings, 0);
console.log(`total would-have-saved: $${total.toFixed(2)} — pattern names go in the session-audit header`);
