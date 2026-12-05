// @options: {"timeout_ms": 30000}
// @description Runtime self-estimates (2.5, AgentTime #29): read measured
// wall-times of codemode script runs from the savings ledger and emit a
// ledger-derived `@options timeout_ms` suggestion per script shape (p90 ×
// 1.25, rounded up to the next 5s). Saved scripts can adopt the suggestion in
// their @options header; nothing is auto-edited — suggestions are reviewable.
// ARGS: { sinceDays?: 14, scriptHashes?: ["<12-hex>", ...] (default all) }
// @tools: ctx_execute (shell)
const sinceDays = ARGS.sinceDays ?? 14;
const since = Date.now() - sinceDays * 864e5;
let rows = [];
const LEDGER = ARGS.ledgerPath || "/Users/stanchito/.pi/codemode-savings/savings.jsonl";
try { rows = (await import("node:fs")).readFileSync(LEDGER, "utf8").split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { rows = []; }
// measured wall-times per script shape (scriptHash; exclude non-codemode guard rows without a hash)
const byHash = new Map();
for (const r of rows) {
  if (!r.scriptHash || !r.wallMs || typeof r.wallMs !== "number") continue;
  if (new Date(r.ts).getTime() < since) continue;
  const arr = byHash.get(r.scriptHash) ?? [];
  arr.push(r.wallMs); byHash.set(r.scriptHash, arr);
}
const round5 = (ms) => Math.ceil(ms / 5000) * 5000;
const suggestions = [];
for (const [h, arr] of byHash) {
  arr.sort((a, b) => a - b);
  const p90 = arr[Math.ceil((arr.length - 1) * 0.9)];
  const suggested = round5(p90 * 1.25);
  const map = rows.find((r) => r.scriptHash === h && r.runner);
  suggestions.push({ scriptHash: h, runner: map?.runner ?? null, samples: arr.length, p50: arr[Math.floor(arr.length / 2)], p90, suggestedTimeoutMs: suggested, currentHeaderMs: map ? null : undefined });
}
const hints = suggestions.length
  ? suggestions.map((s) => `  ${s.runner ? `runner=${s.runner}` : `hash=${s.scriptHash}`}: ${s.samples} runs, p90=${s.p90}ms → @options {"timeout_ms": ${s.suggestedTimeoutMs}}`)
  : ["  (no wallMs rows yet — codemode-savings starts recording wallMs now; rerun after a few script sessions)"];
return { suggestions: suggestions.slice(0, 10), hintLines: hints };
