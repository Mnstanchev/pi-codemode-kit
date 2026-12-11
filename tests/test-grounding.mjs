// Grounding guard: citation check + graph-first gate + settle boundary + session-start gate revoke.
// Run: node --experimental-strip-types tests/test-grounding.mjs
import assert from "node:assert";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCitations, discoveryBlock, isGraphCall } from "../extensions/lib/grounding.mjs";
// decision-store writes under homedir(): point HOME at a temp dir so tests never pollute the real ledger
process.env.HOME = mkdtempSync(join(tmpdir(), "grd-home-"));
const { default: guard } = await import("../extensions/grounding-guard.ts");
const { default: gate } = await import("../extensions/discovery-gate.ts");

const dir = mkdtempSync(join(tmpdir(), "grd-"));
mkdirSync(join(dir, "src"));
writeFileSync(join(dir, "src", "a.ts"), "1\n2\n3\n");
const cc = (t) => checkCitations(t, { cwd: dir });

// --- citations
assert.equal(cc("see src/a.ts:2 for it").missing.length, 0, "real path+line ok");
assert.equal(cc("see src/a.ts:2-3").missing.length, 0, "range inside file ok");
assert.match(cc("see src/a.ts:99").missing[0].why, /beyond end/, "line past EOF flagged");
assert.equal(cc("see src/ghost.ts").missing[0].raw, "src/ghost.ts", "invented path flagged");
assert.equal(cc(`absolute ${join(dir, "src/a.ts")} fine`).missing.length, 0);
assert.equal(cc("see /nope/x/y.ts").missing.length, 1);
assert.equal(cc("docs at https://example.com/a/b/c.html and https://x.io/docs/y.md").missing.length, 0, "URLs ignored");
assert.equal(cc("I will create src/brand-new.ts for this").missing.length, 0, "proposals skipped");
assert.equal(cc("glob src/*.ts and bare a.ts").missing.length, 0, "globs/bare names skipped");
assert.equal(cc("The file extensions/zz-ghost.ts does not exist in this repo.").missing.length, 0, "honest not-found is not a hallucination");
assert.equal(cc("No such file: src/ghost.ts").missing.length, 0);
assert.equal(cc("src/ghost.ts defines it.\nAlso src/nope.ts does not exist.").missing[0]?.raw, "src/ghost.ts", "negation is sentence-scoped");
assert.equal(cc("").checked, 0);

// --- discoveryBlock
const B = (t, i) => discoveryBlock(t, i);
assert(B("bash", { command: "grep -rn foo ~/repo/src" }), "grep blocked");
assert(B("bash", { command: "cd x && rg foo" }), "rg after && blocked");
assert(B("bash", { command: "find . -name '*.ts'" }), "find blocked");
assert(B("bash", { command: "cat src/app.ts" }), "cat code blocked");
assert(B("ctx_execute", { language: "shell", code: "grep -rn foo ." }), "ctx_execute shell blocked");
assert(B("read", { path: "/Users/x/proj/src/app.ts" }), "read code blocked");
assert(!B("bash", { command: "git log | grep fix" }), "piped filter allowed");
assert(!B("bash", { command: "npm test" }), "other bash allowed");
assert(!B("read", { path: "/Users/x/proj/README.md" }), "read md allowed");
assert(!B("read", { path: "/Users/x/.pi/agent/extensions/a.ts" }), ".pi exempt");
assert(!B("bash", { command: "grep -rn foo ~/.pi/agent" }), ".pi grep exempt");
assert(!B("edit", { path: "a.ts" }), "other tools untouched");
assert(isGraphCall("search_graph", {}) && isGraphCall("mcp", { tool: "search_graph" }) && !isGraphCall("bash", {}));

// --- extension wiring through a fake host
function host(active) {
  const h = {};
  return { h, pi: { on: (n, f) => { h[n] = f; }, getActiveTools: () => active, registerCommand() {}, sendUserMessage() {} } };
}
const ctx = (sid) => ({ sessionManager: { getSessionId: () => sid }, cwd: dir, ui: { notify() {} } });
{
  const { h, pi } = host(["bash", "search_graph"]);
  guard(pi);
  const c = ctx("g1");
  const grep = { toolName: "bash", input: { command: "grep -rn foo ." } };
  assert.equal(h.tool_call(grep, c)?.block, true, "blocked before graph");
  assert(!h.tool_call({ ...grep, parentToolCallId: "p" }, c), "nested codemode calls exempt");
  h.tool_call({ toolName: "search_graph", input: {} }, c);
  assert(!h.tool_call(grep, c), "allowed after one graph call");

  // no graph tools active (worker without MCP) → never enforce
  const w = host(["bash"]); guard(w.pi);
  assert(!w.h.tool_call(grep, ctx("g2")), "not enforced without graph tools");

  // settle boundary: invented path → one continuation; same set again → silent
  const say = (t) => h.message_end({ message: { role: "assistant", content: [{ type: "text", text: t }] } }, c);
  const settle = () => h.agent_before_settle({ entries: [] }, c);
  say("It lives in src/ghost.ts:10"); const r1 = settle();
  assert.equal(r1?.continue, true); assert.match(r1.entries[0].content, /src\/ghost\.ts/);
  say("It lives in src/ghost.ts:10"); assert(!settle(), "same fingerprint not re-sent");
  say("Defined in src/a.ts:1"); assert(!settle(), "valid citation passes");
  say("also src/g1.ts"); assert(settle()?.continue); say("also src/g2.ts"); assert(!settle(), "max 2 retries/session");
}
{
  // session-start failure revokes the gate; success keeps it
  const { h, pi } = host([]); gate(pi);
  const c = ctx("d1");
  await h.tool_call({ toolName: "run_saved_script", input: { name: "session-start" } }, c);
  assert(!(await h.tool_call({ toolName: "bash", input: {} }, c)), "open after session-start call");
  h.tool_result({ toolName: "run_saved_script", input: { name: "session-start" }, isError: true }, c);
  assert.equal((await h.tool_call({ toolName: "bash", input: {} }, c))?.block, true, "revoked on failure");
}
console.log("test-grounding: all assertions passed");
