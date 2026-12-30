import assert from "node:assert";
import { execFileSync } from "node:child_process";

const kit = new URL("..", import.meta.url).pathname;
const gate = `${kit}bin/proof-gate.sh`;
function run(before, after) {
  try {
    return { ok: true, out: execFileSync("bash", [gate, before, after], { encoding: "utf8" }) };
  } catch (e) {
    return { ok: false, out: String(e.stdout || e.message) };
  }
}
assert.equal(run("false", "true").ok, true, "fails before, passes after");
assert.equal(run("true", "true").ok, false, "before already passes -> reject");
assert.equal(run("false", "false").ok, false, "after fails -> reject");
console.log("test-proof-gate OK");
