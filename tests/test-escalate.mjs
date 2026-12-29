// P0.4 escalate.js — sanitization unit: with a VERDICT-carrying reply, the
// mechanism/reason text must not leak into the return value.
import assert from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runScript } from "./run-script.mjs";
// 2026-12-29: the test used to drop fixture files into the real ~/.pi/agent/escalations queue.
process.env.ESCALATIONS_DIR = mkdtempSync(join(tmpdir(), "escalate-test-"));

const REPLY = `VERDICT: REJECT
SCOPE: merge of branch mt-99
reason: the evaluator found the retry loop because your diff reuses the
randomness-seeded test harness — fix it by mocking the RNG (mechanism!).`;

const tools = {
  ctx_execute: async () => REPLY,
};
const r = await runScript(new URL("../skills/code-mode-saved/scripts/escalate.js", import.meta.url).pathname, { question: "why reject" }, tools);
assert(r.verdict.startsWith("VERDICT: REJECT"));
assert(!JSON.stringify(r).includes("RNG") && !JSON.stringify(r).includes("mocking"), "mechanism text must be redacted");
assert(Array.isArray(r.scope) && r.scope[0].startsWith("SCOPE:"), "scope survives sanitization");
console.log("PASS escalate sanitize: verdict + scope only, mechanism redacted");
