// Steer delivery + held-turn false-positive regression test (2026-12-06).
// Background: event ctxs expose NO sendUserMessage — the old
// `ctx.sendUserMessage?.()` silently no-op'd 983 recorded steers. Delivery now
// goes through extensions/steer.ts bound to the pi object. This test drives the
// REAL tool_call handler of openrouter-workspace-cost and asserts the steer is
// actually delivered (not just recorded), plus:
//  - bash sleep >=30s is now BLOCKED (example-app worker loophole closed)
//  - bash sleep <30s still only warns (legit short waits stay usable)
// Run: node --experimental-strip-types tests/test-steer-delivery.mjs
import assert from "node:assert";
import guard from "../extensions/openrouter-workspace-cost.ts";
import { bindSteerSender, deliverSteer } from "../extensions/steer.ts";

const steers = [];
const fakePi = {
  on: () => {},
  sendUserMessage: (msg, opts) => { steers.push({ msg, opts }); },
  ui: { notify: () => {} },
};
bindSteerSender(fakePi);

const handlers = {};
guard({
  on: (n, h) => { handlers[n] = h; },
  ui: { notify: () => {} },
  sendUserMessage: () => { throw new Error("event-ctx sender must NOT be used"); },
});

const mkCtx = () => ({
  sessionManager: { getSessionId: () => "steer-test-session" },
  cwd: "/tmp",
  model: undefined,
  ui: { notify: () => {} },
});

// 1st sleep-poll fire (polls reaches 2 across two bash sleeps) → steer delivered
handlers.tool_call({ name: "bash", input: { command: "sleep 1" } }, mkCtx());
assert.strictEqual(steers.length, 0, "one sleep must not fire yet");
handlers.tool_call({ name: "bash", input: { command: "sleep 1" } }, mkCtx());
assert.strictEqual(steers.length, 1, "second sleep-poll must deliver ONE steer via pi.sendUserMessage");
assert.match(steers[0].msg, /GUARD STEER/);
assert.strictEqual(steers[0].opts.deliverAs, "steer");

// Coalescing: an immediate same-kind fire must NOT stack a second message
handlers.tool_call({ name: "bash", input: { command: "sleep 2" } }, mkCtx());
assert.strictEqual(steers.length, 1, "same-kind steers coalesce within 60s");

// Coalesce window must not suppress LATER distinct fires: different kind steers
const before = steers.length;
const sent = deliverSteer("steer-test-session", "other-kind", "GUARD STEER (other-kind): test message.");
assert.ok(sent, "a distinct kind must deliver even right after another steer");
assert.strictEqual(steers.length, before + 1, "distinct-kind steer appended");

// Held-turn: bash with sleep >=30s is BLOCKED (was toast-only — worker loophole)
const blocked = handlers.tool_call(
  { name: "bash", input: { command: "nohup bash job.sh > log 2>&1 & echo launched; sleep 150; grep DONE log" } },
  mkCtx(),
);
assert.ok(blocked && blocked.block === true, "bash sleep>=30s must be blocked");
assert.match(blocked.reason, /Held-turn guard/);

// Held-turn: bash with a short sleep stays unblocked (toast path)
const unblocked = handlers.tool_call(
  { name: "bash", input: { command: "sleep 5; echo done" } },
  mkCtx(),
);
assert.ok(!(unblocked && unblocked.block === true), "short bash sleep must not be blocked");

console.log("steer-delivery: all assertions passed");

// Secret-guard regressions (2026-12-06, example-app worker): `process\.env` in a
// command is NOT a secret-file read; real .env denial #2 steers without the
// sid TDZ crash that poisoned 5 tool calls in session 01a24ca1.
process.env.ORCA_TERMINAL_HANDLE = "test";
const { default: sg } = await import("../extensions/secret-guard.ts");
const sgh = {};
sg({ on: (n, h) => { sgh[n] = h; }, ui: { notify: () => {} } });
const sgCtx = () => ({ sessionManager: { getSessionId: () => "sg-steer-test" }, cwd: "/tmp", ui: { confirm: async () => false } });
const grepEnv = await sgh.tool_call(
  { name: "bash", input: { command: `grep -rho "process\\.env\\.[A-Z_]*" node_modules/@bus/core/src | sort -u | head -12` } },
  sgCtx(),
);
assert.strictEqual(grepEnv, undefined, "process\\.env grep must not be denied as a secret-file read");
const deny1 = await sgh.tool_call({ name: "read", input: { path: "/repo/.env" } }, sgCtx());
const deny2 = await sgh.tool_call({ name: "read", input: { path: "/repo/.env" } }, sgCtx());
assert.ok(deny1?.block && deny2?.block, "real .env reads stay denied");
assert.ok(!JSON.stringify(deny2).includes("before initialization"), "no sid TDZ crash on the steer path");
assert.ok(steers.some((s) => s.msg.includes("GUARD STEER (secret-guard)")), "second .env denial delivered a secret-guard steer");
console.log("secret-guard: all assertions passed");
