process.env.PI_LEDGER_DIR = "/tmp/pi-ledger-test-" + process.pid; // never write the real cost ledger
// Decision A (2026-12-14): a cost/context fire is a CHECKPOINT (auto-compact + continue), not a stop.
// Also: critical steers keep their own rate-limit lane so ladder/identical-call floods cannot starve them.
// Run: node --experimental-strip-types tests/test-checkpoint-continue.mjs
import assert from "node:assert";
const { default: guard } = await import("../extensions/openrouter-workspace-cost.ts");
import { bindSteerSender, deliverSteer } from "../extensions/steer.ts";

const steers = [];
bindSteerSender({ sendUserMessage: (m) => steers.push(m) });
const handlers = {};
guard({ on: (n, h) => { handlers[n] = h; }, ui: { notify: () => {} } });

let compacts = 0;
const mkCtx = (sid, withCompact) => ({
  sessionManager: { getSessionId: () => sid },
  cwd: "/tmp",
  model: { provider: "openrouter", id: "z-ai/glm-5.3-flash" },
  ui: { notify: () => {} },
  ...(withCompact ? { compact: (o) => { compacts++; assert.ok(o.customInstructions.includes("Keep:")); o?.onComplete?.(); } } : {}),
});
const msg = (cost) => ({ role: "assistant", usage: { input: 10, cacheRead: 1000, cost: { total: cost } } });

// 1) unattended cost-rung fire: compacts, steers CHECKPOINT (not the HANDOFF stop-order)
process.env.ORCA_TERMINAL_HANDLE = "t";
await handlers.message_end({ message: msg(1.6) }, mkCtx("ckpt-1", true));
assert.strictEqual(compacts, 1, "cost fire must auto-compact once");
assert.ok(steers.at(-1).startsWith("GUARD CHECKPOINT"), "checkpoint steer expected: " + steers.at(-1)?.slice(0, 60));
assert.ok(!steers.at(-1).includes("Do NOT continue working"), "must not be the stop-order");
console.log("PASS unattended cost fire -> compact + continue");

// 2) cooldown: another rung inside 25 requests must not compact again
await handlers.message_end({ message: msg(2.0) }, mkCtx("ckpt-1", true));
assert.strictEqual(compacts, 1, "cooldown must prevent a second compaction");
console.log("PASS cooldown");

// 3) fallback: no ctx.compact -> old HANDOFF stop-order still delivered
await handlers.message_end({ message: msg(1.6) }, mkCtx("ckpt-2", false));
assert.ok(steers.at(-1).includes("GUARD TRIPPED"), "fallback must be the HANDOFF stop-order");
console.log("PASS fallback to stop-order when compaction unavailable");

// 4) attended session: cost rung stays advisory (no auto-compact)
delete process.env.ORCA_TERMINAL_HANDLE;
const before = compacts;
await handlers.message_end({ message: msg(2.5) }, mkCtx("ckpt-3", true));
assert.strictEqual(compacts, before, "attended cost fire must not auto-compact");
console.log("PASS attended cost fire is advisory");

// 5) critical lane: flood ordinary steers, critical one still delivered
const n0 = steers.length;
for (let i = 0; i < 8; i++) deliverSteer("lane-1", "ordinary-kind-" + i, "x" + i);
assert.strictEqual(steers.length - n0, 6, "ordinary lane caps at 6/hour");
assert.strictEqual(deliverSteer("lane-1", "guard-checkpoint-test", "critical"), true, "critical steer must bypass the ordinary cap");
console.log("PASS critical lane not starved");
console.log("checkpoint-continue: all assertions passed");
