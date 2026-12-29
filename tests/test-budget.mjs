process.env.PI_LEDGER_DIR = "/tmp/pi-ledger-test-" + process.pid; // never write the real cost ledger
// R-010 v2 churn cap -> checkpoint (auto-compact) + decision B: PI_TASK_BUDGET_USD replaces the
// $0.75 post-checkpoint stop-order. Run: node --experimental-strip-types tests/test-budget.mjs
import assert from "node:assert";
const { default: guard } = await import("../extensions/openrouter-workspace-cost.ts");
import { bindSteerSender } from "../extensions/steer.ts";
const steers = [];
bindSteerSender({ sendUserMessage: (m) => steers.push(m) });
process.env.ORCA_TERMINAL_HANDLE = "t";
const handlers = {};
guard({ on: (n, h) => { handlers[n] = h; }, ui: { notify: () => {} } });
let compacts = 0;
const mk = (sid) => ({
  sessionManager: { getSessionId: () => sid }, cwd: "/tmp",
  model: { provider: "openrouter", id: "z-ai/glm-5.3-flash", contextWindow: 1_000_000 },
  ui: { notify: () => {} }, compact: (o) => { compacts++; o?.onComplete?.(); },
});
const msg = (tok, cost) => ({ role: "assistant", usage: { input: tok, cacheRead: 0, cost: { total: cost } } });
async function toChurnCap(sid) { for (let i = 0; i < 25; i++) await handlers.message_end({ message: msg(200_000, 0.01) }, mk(sid)); }

// 1) unattended: 4 window-equivalents -> auto-compact + checkpoint steer (no static $ rung involved)
await toChurnCap("b-1");
assert.strictEqual(compacts, 1, "churn cap must auto-compact");
assert.ok(steers.at(-1).startsWith("GUARD CHECKPOINT"), steers.at(-1)?.slice(0, 60));
console.log("PASS churn cap -> checkpoint");

// 2) no budget: still burning $0.80 after the checkpoint = stuck -> stop-order
await handlers.message_end({ message: msg(1000, 0.8) }, mk("b-1"));
assert.ok(steers.at(-1).includes("GUARD TRIPPED"), "no budget: stop-order after $0.75 post-checkpoint: " + steers.at(-1)?.slice(0, 50));
console.log("PASS no budget -> stop-order after $0.75 post-checkpoint");

// 3) budget $3: same spend is allowed; stop only when the budget is spent
process.env.PI_TASK_BUDGET_USD = "3";
await toChurnCap("b-2");
const n = steers.length;
await handlers.message_end({ message: msg(1000, 0.8) }, mk("b-2"));
assert.strictEqual(steers.length, n, "within budget: no stop-order");
await handlers.message_end({ message: msg(1000, 2.5) }, mk("b-2"));
assert.ok(steers.at(-1).startsWith("BUDGET:"), "budget spent -> BUDGET steer: " + steers.at(-1)?.slice(0, 50));
console.log("PASS budget: allowed within, stop when spent");
delete process.env.PI_TASK_BUDGET_USD;

// 4) floor (2026-12-14): small contexts never trip the churn cap, however many requests
const c0 = compacts;
for (let i = 0; i < 400; i++) await handlers.message_end({ message: msg(40_000, 0.001) }, mk("b-small"));
assert.strictEqual(compacts, c0, "40k-context session must never churn-fire");
console.log("PASS small context never fires");
// 5) at most 3 auto-compactions per session, then the stop-order takes over
const c1 = compacts; let notes = 0;
const mkN = () => ({ ...mk("b-loop"), ui: { notify: (m) => { if (String(m).startsWith("Churn cap")) notes++; } } });
for (let i = 0; i < 400; i++) await handlers.message_end({ message: msg(200_000, 0.001) }, mkN());
assert.strictEqual(compacts - c1, 3, "auto-compactions capped at 3, got " + (compacts - c1));
assert.strictEqual(notes, 4, "3 compact-fires + 1 stop-order fire expected, got " + notes);
console.log("PASS compaction cap -> stop-order");
console.log("budget: all assertions passed");
