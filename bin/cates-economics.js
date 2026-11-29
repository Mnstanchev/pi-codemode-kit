#!/usr/bin/env node
// cates-economics — emit CATES TOKEN-ECONOMICS-shaped request records from the
// usage ledger (2026-11-29 item 26). Unclassified fields stay explicitly
// "unclassified"/null — never guessed (CATES honesty rules).
// Usage: node cates-economics.js > cates-economics.json
const fs = require("fs"), path = require("path");
const ledger = path.join(process.env.HOME, ".pi/openrouter-workspace-cost/usage.jsonl");
const rows = fs.readFileSync(ledger, "utf8").split("\n").filter(Boolean)
  .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  .filter(r => (r.tokens?.total ?? 0) > 0)
  .map(r => ({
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
console.log(JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), requests: rows }, null, 1));
