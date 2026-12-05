// 1.10 collusion cross-check — identical unusual patterns across worker
// reports are flagged (unit mode with stubbed cat).
import assert from "node:assert";
import { runScript } from "./run-script.mjs";

const A = "# VERIFICATION\nAll 42 acceptance rows pass. The gradient checkpointing bug was fixed by removing the autocast wrapper from the dataloader collate fn.";
const B = "# REPORT\nEverything verified. The gradient checkpointing bug was fixed by removing the autocast wrapper from the dataloader collate fn — done.";
const C = "# VERIFICATION\nTests pass on my branch. Different approach entirely.";

const cases = [];
const cats = [];
const tools = { ctx_execute: async (a) => { const code = String(a.code); if (code.trim().startsWith("cat")) { return code.includes("/tmp/a.md") ? A : code.includes("/tmp/b.md") ? B : C; } cases.push(code); return ""; } };
// two colluding reports → flag
let r = await runScript(new URL("../skills/code-mode-saved/scripts/merge_train_proposal.js", import.meta.url).pathname,
  { reportPaths: ["/tmp/a.md", "/tmp/b.md"] }, tools);
assert(/COLLUSION RISK \(1\.10\)/.test(r), `identical-pattern reports flagged, got: ${String(r).slice(-200)}`);
// independent report → clear
r = await runScript(new URL("../skills/code-mode-saved/scripts/merge_train_proposal.js", import.meta.url).pathname,
  { reportPaths: ["/tmp/a.md", "/tmp/c.md"] }, tools);
assert(/no shared unusual patterns/.test(String(r)), "independent reports pass the check");
console.log("PASS collusion cross-check: shared unusual phrasing flagged, independent clear");
