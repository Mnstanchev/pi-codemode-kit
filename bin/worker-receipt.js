#!/usr/bin/env node
// worker-receipt — #47 (2026-11-29): one standard evidence format for ANY
// coordinator/analyzer. Builds receipts.json for a session: ledger totals,
// guard fires, costAtFire deltas, claim flags. Written next to the worker's
// VERIFICATION.md or to stdout. Usage: node worker-receipt.js <sessionId> [--out <path>]
const fs = require("fs"), path = require("path");
const sid = process.argv[2];
if (!sid) { console.error("usage: worker-receipt.js <sessionId> [--out <path>]"); process.exit(2); }
const outIdx = process.argv.indexOf("--out");
const outPath = outIdx > -1 ? process.argv[outIdx + 1] : null;
const HOME = process.env.HOME;
const rows = fs.readFileSync(path.join(HOME, ".pi/openrouter-workspace-cost/usage.jsonl"), "utf8")
  .split("\n").filter(l => l.includes(sid))
  .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
if (!rows.length) { console.error(`no ledger rows for ${sid}`); process.exit(1); }
const cost = rows.reduce((a, r) => a + (r.costUsd || 0), 0);
const reqs = rows.length;
const tokens = rows.reduce((a, r) => a + (r.tokens?.total || 0), 0);
const cacheRead = rows.reduce((a, r) => a + (r.tokens?.cacheRead || 0), 0);
const interventions = rows.filter(r => Object.keys(r.interventions ?? r).some(k => /Fired|Claim|churn/.test(k)));
const fires = rows.filter(r => r.guardFired !== undefined).length;
const ladder = rows.filter(r => r.ladderFired).length;
const claims = rows.filter(r => r.unverifiedClaim).length;
const models = [...new Set(rows.map(r => r.model))];
const guardError = rows.filter(r => r.guardError);
const receipt = {
  schemaVersion: 1,
  recordType: "worker-receipt",
  generatedAt: new Date().toISOString(),
  sessionId: sid,
  workspace: rows[0].workspace,
  models,
  totals: { requests: reqs, costUsd: Math.round(cost * 10000) / 10000, tokens, cacheReadTokens: cacheRead },
  guardEffectiveness: {
    fires, ladderFires: ladder,
    costAtFire: rows.find(r => r.costAtFire)?.costAtFire ?? null,
    primeCostAtFire: rows.find(r => r.primeCostAtFire)?.primeCostAtFire ?? null,
    spendAfterFire: rows.find(r => r.costAtFire) ? Math.round((cost - rows.find(r => r.costAtFire).costAtFire) * 10000) / 10000 : null,
    unverifiedClaims: claims, churnSteered: rows.some(r => r.churnSteered),
  },
  guardErrors: guardError.map(r => r.guardError),
  interventions: interventions.length,
  verdict: claims === 0 && fires <= 2 ? "clean" : claims > 0 ? "unverified-claims" : "guard-churn",
};
const json = JSON.stringify(receipt, null, 2);
if (outPath) { fs.writeFileSync(outPath, json); console.log(`receipt -> ${outPath}`); }
else console.log(json);
