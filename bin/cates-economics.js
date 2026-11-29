#!/usr/bin/env node
// cates-economics — emit CATES TOKEN-ECONOMICS-shaped request records from the
// usage ledger (2026-11-29 item 26). Unclassified fields stay explicitly
// "unclassified"/null — never guessed (CATES honesty rules).
// Usage: node cates-economics.js [--acp] > out.json
//   --acp emits the ACP session-usage RFD shape instead (item 46/A6):
//   per-session usage_update records as agents-speaking-ACP hosts expect.
const fs = require("fs"), path = require("path");
const ledger = path.join(process.env.HOME, ".pi/openrouter-workspace-cost/usage.jsonl");
// sanitize lone surrogates (Node JSON.stringify emits unpaired \uDXXX escapes
// that strict JSON parsers reject) — sessions inherit them from tool output.
const clean = (v) => typeof v === "string" ? v.replace(/[\uDC80-\uDFFF]/g, "\uFFFD") : v;
const rows0 = fs.readFileSync(ledger, "utf8").split("\n").filter(Boolean)
  .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  .filter(r => (r.tokens?.total ?? 0) > 0)
  .map(r => ({ ...r, sessionId: clean(r.sessionId), workspace: clean(r.workspace) }));
const rows = rows0;

if (process.argv.includes("--acp")) {
  const bySid = new Map();
  for (const r of rows) {
    const s = bySid.get(r.sessionId) ?? { type: "session.usage", sessionId: r.sessionId, workspace: r.workspace, requests: 0, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 0 } };
    s.usage.inputTokens += r.tokens?.input ?? 0;
    s.usage.outputTokens += r.tokens?.output ?? 0;
    s.usage.cacheReadTokens += r.tokens?.cacheRead ?? 0;
    s.usage.cacheWriteTokens += r.tokens?.cacheWrite ?? 0;
    s.usage.totalCostUsd = Math.round((s.usage.totalCostUsd + (r.costUsd || 0)) * 10000) / 10000;
    s.requests++;
    bySid.set(r.sessionId, s);
  }
  console.log(JSON.stringify({ schemaVersion: 1, dialect: "acp-session-usage-rfd", sessions: [...bySid.values()] }, null, 1));
  process.exit(0);
}

const requests = rows.map(r => ({
  schemaVersion: 1,
  recordType: "model-request",
  timestamp: r.timestamp,
  sessionId: r.sessionId,
  workspace: r.workspace,
  model: r.model,
  provider: r.provider,
  usage: {
    inputTokens: r.tokens?.input ?? 0,
    outputTokens: r.tokens?.output ?? 0,
    cacheReadTokens: r.tokens?.cacheRead ?? 0,
    cacheWriteTokens: r.tokens?.cacheWrite ?? 0,
  },
  charges: { totalUsd: r.costUsd ?? 0, currency: "USD", rateProvenance: "openrouter-reported-at-call" },
  status: r.guardError ? "error" : "unclassified",
  purpose: "unclassified",
  outcomeReference: null,
  interventions: {
    ...(r.guardFired !== undefined ? { guardFired: r.guardFired } : {}),
    ...(r.costAtFire !== undefined ? { costAtFire: r.costAtFire } : {}),
    ...(r.primeCostAtFire !== undefined ? { primeCostAtFire: r.primeCostAtFire } : {}),
    ...(r.ladderFired ? { ladderFired: true } : {}),
    ...(r.unverifiedClaim ? { unverifiedClaim: true } : {}),
    ...(r.churnSteered ? { churnSteered: true } : {}),
  },
}));
console.log(JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), requests }, null, 1));
