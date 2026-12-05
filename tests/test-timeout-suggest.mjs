// 2.5 timeout_suggest.js — ledger-derived timeout suggestions (unit mode).
import assert from "node:assert";
import { runScript } from "./run-script.mjs";
import { writeFileSync } from "node:fs";

const rows = [
  { ts: "2026-12-04T10:00:00Z", scriptHash: "aaaa0000bbbb", wallMs: 1000, runner: "session-start" },
  { ts: "2026-12-04T10:00:01Z", scriptHash: "aaaa0000bbbb", wallMs: 2000, runner: "session-start" },
  { ts: "2026-12-04T10:00:02Z", scriptHash: "aaaa0000bbbb", wallMs: 10000, runner: "session-start" },
  { ts: "2026-12-04T10:00:03Z", scriptHash: "cccc0000dddd", wallMs: 500, runner: "ruling_sweep" },
];
const tmp = "/tmp/timeout-suggest-test.jsonl";
writeFileSync(tmp, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const r = await runScript(new URL("../skills/code-mode-saved/scripts/timeout_suggest.js", import.meta.url).pathname, { ledgerPath: tmp }, {});
assert(Array.isArray(r.suggestions) && r.suggestions.length === 2, `2 shapes, got ${r.suggestions?.length}`);
const a = r.suggestions.find((s) => s.scriptHash === "aaaa0000bbbb");
assert(a.samples === 3 && a.p90 === 10000, `p90 from sorted samples, got ${a.p90}`);
// p90*1.25 = 12500 → round up to next 5s = 15000
assert(a.suggestedTimeoutMs === 15000, `suggested 15000, got ${a.suggestedTimeoutMs}`);
assert(r.hintLines.some((l) => l.includes("session-start") && l.includes("15000")), "hint line carries runner + suggestion");
console.log("PASS timeout_suggest: p90 wall-times → @options timeout_ms suggestions");
