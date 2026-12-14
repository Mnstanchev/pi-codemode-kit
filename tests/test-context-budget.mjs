process.env.PI_LEDGER_DIR = "/tmp/pi-ledger-test-" + process.pid; // never write the real cost ledger
import assert from "node:assert";
const { default: guard } = await import("../extensions/openrouter-workspace-cost.ts");
import { bindSteerSender } from "../extensions/steer.ts";
const steers = [];
bindSteerSender({ sendUserMessage: (m, o) => steers.push(m) });
process.env.ORCA_TERMINAL_HANDLE = "t";
const handlers = {};
guard({ on: (n, h) => { handlers[n] = h; }, ui: { notify: () => {} } });
const ctx = () => ({
  sessionManager: { getSessionId: () => "ctxbudget" },
  cwd: "/tmp",
  model: { provider: "openrouter", id: "z-ai/glm-5.3-flash" },
  ui: { notify: () => {} },
});
const msg = (cr) => ({ role: "assistant", usage: { input: 10, cacheRead: cr, cost: { total: 0.01 } } });
handlers.message_end({ message: msg(300_000) }, ctx());
console.log("steers@300k:", steers.length, (steers[0] || "").slice(0, 55));
handlers.message_end({ message: msg(420_000) }, ctx());
console.log("steers@420k:", steers.length, (steers[1] || "").slice(0, 55));
handlers.message_end({ message: msg(420_000) }, ctx());
console.log("after repeat 420k:", steers.length, "(must stay 2)");
assert.strictEqual(steers.length, 2, "soft+hard fire once each, never twice");
assert.ok(steers[0].includes("ctx budget soft"), "soft text");
assert.ok(steers[1].includes("ctx budget hard"), "hard text");
console.log("context-budget: all assertions passed");
