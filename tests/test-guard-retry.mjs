process.env.PI_LEDGER_DIR = "/tmp/pi-ledger-test-" + process.pid; // never write the real cost ledger
// P0.3 identical-retry deny — drives the REAL extension handlers (pi.on contract)
// through a fake host. Run: node --experimental-strip-types tests/test-guard-retry.mjs
import assert from "node:assert";
import { tmpdir } from "node:os";
const { default: ext } = await import("../extensions/openrouter-workspace-cost.ts");

const handlers = {};
const fakePi = { on: (name, h) => { handlers[name] = h; }, ui: { notify: () => {} } };
const sid = "s-test-1";
const baseCtx = () => ({
  sessionManager: { getSessionId: () => sid },
  cwd: tmpdir(),
  model: undefined, // non-openrouter: skips ledger rows, keeps toolResult branch
  ui: { notify: () => {} },
});
ext(fakePi);
assert(handlers.tool_call, "extension must register tool_call");
assert(handlers.message_end, "extension must register message_end");

const call = (input) => handlers.tool_call({ name: "bash", input }, baseCtx());
const result = (isError) =>
  handlers.message_end({ message: { role: "toolResult", isError, toolName: "bash", content: [] } }, baseCtx());

// 1. first call passes
assert(!call({ command: "npm test" }));
// 2. it failed → fingerprint armed
result(true);
// 3. byte-identical retry DENIED with P0.3 hint
const deny = call({ command: "npm test" });
assert(deny?.block === true, "identical retry after failure must be denied");
assert.match(String(deny?.reason), /Identical-retry deny \(P0\.3, 1\/6/);
// 4. different input passes
assert(!call({ command: "npm run test -- --bail" }));
// 5. success clears the denial
result(false);
assert(!call({ command: "npm test" }), "identical call after SUCCESS must not be denied");
result(true); // re-arm by failing it again

// 6. normalization: sorted-key JSON — same args, different key order = same fingerprint
result(false); // success clears
call({ b: 2, a: 1 }); // set pending with input #1
result(true);
const denyN = call({ a: 1, b: 2 });
assert(denyN?.block === true, "key-order-normalized identical retry must be denied");
result(false);

// 7. other tools never leak fingerprints across tools
call({ command: "echo x" }); result(true);
assert(!handlers.tool_call({ name: "ctx_execute", input: { code: "echo x", language: "shell" } }, baseCtx()));

// 8. whitespace-only variants share a fingerprint (trailing newline cannot dodge the deny)
call({ command: "make build" }); result(true);
assert(call({ command: "make build \n" })?.block === true, "trailing-whitespace variant must be denied");

// 9. doom-loop ladder: 6th consecutive denied identical retry hard-stops with terminate
let last;
for (let k = 0; k < 5; k++) last = call({ command: "make build" }); // denies 2..6 (the whitespace variant above was deny #1)
assert(last?.terminate === true && /DOOM LOOP STOP/.test(last.reason), "6th deny must carry terminate:true");
result(false); // success resets the streak
call({ command: "make build" }); result(true);
const again = call({ command: "make build" });
assert(again?.block === true && !again.terminate, "streak resets after success");

console.log("test-guard-retry: all assertions passed");
