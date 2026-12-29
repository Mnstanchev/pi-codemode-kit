// Churn-cap compaction must defer while pi is busy and run on agent_settled.
process.env.PI_LEDGER_DIR = "/tmp/pi-ledger-defer-" + process.pid;
process.env.ORCA_PANE_KEY = "1"; // unattended branch
import assert from "node:assert";
import { tmpdir } from "node:os";
const { default: ext } = await import("../extensions/openrouter-workspace-cost.ts");

const handlers = {};
const fakePi = { on: (name, h) => { handlers[name] = h; }, ui: { notify: () => {} } };
const sid = "s-test-defer";
let idle = false;
let compactCalls = 0;
const notes = [];
const ctx = {
  sessionManager: { getSessionId: () => sid },
  cwd: tmpdir(),
  model: { provider: "openrouter", id: "deepseek/deepseek-v4.1-flash-1214", contextWindow: 1_000_000 },
  ui: { notify: (m) => notes.push(m) },
  isIdle: () => idle,
  compact: (o) => { compactCalls++; o?.onComplete?.(); },
};
ext(fakePi);
assert(handlers.agent_settled, "extension must register agent_settled");
const assistant = (n) => ({
  message: {
    role: "assistant",
    content: [{ type: "text", text: "working" }],
    usage: { input: 300_000, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 300_010, cost: { total: 0.001 * n } },
  },
});
for (let i = 1; i <= 15; i++) await handlers.message_end(assistant(i), ctx);
assert(notes.some((m) => /Churn cap/.test(m)), "churn cap must fire");
assert.equal(compactCalls, 0, "must not compact while busy (would abort the run)");
idle = true;
await handlers.agent_settled({}, ctx);
assert.equal(compactCalls, 1, "deferred compaction must run at agent_settled");
console.log("test-guard-compact-defer: all assertions passed");
