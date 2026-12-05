// v2.5 setpoint.js — routing by risk tier from CONFIG-harness.json (unit mode
// with a stubbed config read).
import assert from "node:assert";
import { runScript } from "./run-script.mjs";

const CFG = JSON.stringify({
  setpoint: {
    routes: [
      { match: "^git (push|commit --amend)|^npm publish|deploy|rm -rf", executor: "user-gate", why: "R-001" },
      { match: "npm (run )?test|tsc|build", executor: "script" },
      { match: "^docker", executor: "script", note: "R-014" },
      { match: "(review|grade|judge)", executor: "flash", why: "R-005" },
    ],
    defaultExecutor: "script",
  },
});
let mode = "config";
const tools = { ctx_execute: async () => (mode === "config" ? CFG : "{}") };
const runSaved = async () => ({ suggestions: [] });
globalThis.runSaved = undefined;
const path = new URL("../skills/code-mode-saved/scripts/setpoint.js", import.meta.url).pathname;
// runSaved is referenced in tune mode only — route mode never touches it.
const r1 = await runScript(path, { op: "git push origin master" }, tools);
assert(r1.executor === "user-gate", "irreversible op routes to user gate (R-001)");
const r2 = await runScript(path, { op: "npm run test --silent" }, tools);
assert(r2.executor === "script", "deterministic op routes to script");
const r3 = await runScript(path, { op: "review the merge diff" }, tools);
assert(r3.executor === "flash", "judgment op routes to flash first (R-005)");
const r4 = await runScript(path, { op: "weird unmapped operation" }, tools);
assert(r4.executor === "script" && r4.why.includes("deterministic default"), "default executor");
const r5 = await runScript(path, { op: "docker compose up -p example-app-test" }, tools);
assert(r5.executor === "script" && r5.why === "R-014", "docker routes with R-014 note");
console.log("PASS setpoint routing: user-gate / script / flash tiers from config data");
