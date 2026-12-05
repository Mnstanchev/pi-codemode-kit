// P3.5 out-of-band runner enforcement — drives the REAL saved-runner tool
// handler with a fake host: a script declaring timeout_ms>120s must be denied
// without HELD_TURN_ALLOW, and allowed with it.
import assert from "node:assert";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import runner from "../extensions/saved-runner.ts";

const scriptPath = join(process.env.HOME, ".pi", "agent", "skills", "code-mode-saved", "scripts", "_test-hold.js");
writeFileSync(scriptPath, '// @options: {"timeout_ms": 300000}\n// @description selftest\nreturn "ran";\n');

let handlers = {};
runner({ registerTool: (t) => { handlers[t.name] = t; }, on: () => {} });
const call = handlers.run_saved_script.execute;
const ctx = () => ({
  sessionManager: { getSessionId: () => "p35-test" },
  cwd: "/tmp",
  ui: { notify: () => {} },
  sendMessage: async () => {},
  model: undefined,
});
const res = await call("tc1", { name: "_test-hold", args: {} }, undefined, undefined, ctx());
console.log("deny result:", JSON.stringify(res).slice(0, 150));
const text = JSON.stringify(res?.content ?? res);
assert(/Runner-held-turn deny \(P3\.5\)|timeout_ms=300000/.test(text), `expected deny, got: ${text.slice(0, 200)}`);
process.env.HELD_TURN_ALLOW = "1";
const res2 = await call("tc2", { name: "_test-hold", args: {} }, undefined, undefined, ctx());
console.log("allow result:", JSON.stringify(res2).slice(0, 150));
const text2 = JSON.stringify(res2?.content ?? res2);
assert(!/Runner-held-turn deny/.test(text2), "HELD_TURN_ALLOW=1 lifts the deny");
console.log("PASS P3.5: runner denies >120s scripts out-of-band; HELD_TURN_ALLOW=1 overrides");
rmSync(scriptPath);
process.exit(0); // fake host leaves a live handle — kill it after assertions pass
