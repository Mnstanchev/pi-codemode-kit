process.env.PI_LEDGER_DIR = "/tmp/pi-ledger-test-" + process.pid; // never write the real cost ledger
// Smoke test for R-010 v2: churn guard (window-equivalents) + window-relative context budget.
// Run: node --experimental-strip-types tests/test-churn-guard.mjs
import { pathToFileURL } from "node:url";

const calls = [];
const handlers = {};
const pi = { on: (name, fn) => { handlers[name] = fn; } };

const mod = await import(new URL("../extensions/openrouter-workspace-cost.ts", import.meta.url));
const factory = mod.default ?? mod;
await factory(pi);

if (!handlers.message_end) throw new Error("extension did not register message_end");

const SID = "test-session";
function makeCtx() {
  return {
    sessionManager: { getSessionId: () => SID },
    model: { id: "z-ai/glm-5.3-flash", provider: "openrouter", contextWindow: 1_000_000 },
    cwd: "/tmp",
    ui: { notify: (...a) => calls.push(a.join(" | ")) },
  };
}
function assistantMsg(promptTokens) {
  return { role: "assistant", content: [{ type: "text", text: "working" }], usage: { cost: { total: 0.01 }, input: promptTokens, cacheRead: 0, cacheWrite: 0 } };
}

// --- Test 1: churn fires at >= 8 window-equivalents (attended), window 1M ---
let fired = null;
for (let i = 0; i < 8; i++) {
  await handlers.message_end({ message: assistantMsg(1_050_000) }, makeCtx());
  fired = calls.find((c) => c.includes("Churn cap"));
}
if (!fired) {
  console.log("DEBUG notifications:", JSON.stringify(calls, null, 2).slice(0, 1500));
  throw new Error("FAIL: churn guard never fired after 4 window-equivalents");
}
console.log("PASS churn fired:", fired.slice(0, 120));

// --- Test 2: 7 equivalents must NOT fire (cap is 8 attended) ---
calls.length = 0;
const sid2 = "test-session-b";
const ctxB = makeCtx();
// fresh session id via a second map key: simplest = new ctx, same handler — guard is keyed by sid, so use sid2 through sessionManager
const ctxB2 = { ...ctxB, sessionManager: { getSessionId: () => sid2 } };
for (let i = 0; i < 7; i++) await handlers.message_end({ message: assistantMsg(1_050_000) }, ctxB2);
if (calls.some((c) => c.includes("Churn cap"))) throw new Error("FAIL: churn fired below cap (7 < 8)");
console.log("PASS no early churn fire at 3x");

// --- Test 3: window-relative context budget — ctxLen 1.05M on 1M window is 105% ≥ hard (85%) ---
// notify text carries the window-relative percent (steer text goes to the
// session, not ui.notify — assert on the visible toast)
const firedB = calls.find((c) => c.includes("% of window"));
if (!firedB) throw new Error("FAIL: window-relative ctx budget hard steer missing");
if (!firedB.includes("% of window")) throw new Error("FAIL: ctx budget message not window-relative");
console.log("PASS ctx budget window-relative:", firedB.slice(0, 100));

// --- Test 4: fallback — model without contextWindow still steers at 250k/400k absolute ---
calls.length = 0;
const ctxC = { ...ctxB, sessionManager: { getSessionId: () => "test-session-c" }, model: { id: "z-ai/glm-5.3-flash", provider: "openrouter", contextWindow: undefined } };
await handlers.message_end({ message: assistantMsg(410_000) }, ctxC);
const fb = calls.find((c) => c.includes("absolute budget"));
if (!fb) throw new Error("FAIL: fallback ctx hard missing at 410k tokens");
console.log("PASS fallback absolute:", fb.slice(0, 100));

console.log("\nALL CHURN GUARD TESTS PASS");
