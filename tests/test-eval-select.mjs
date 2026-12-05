// 1.6+1.7 eval_select — discrimination math on a synthetic history (unit).
import assert from "node:assert";
import { runScript } from "./run-script.mjs";
// Health monitors: FI-01..03 always caught (caught=1.0 ≥ 0.8 → healthy, disc=1).
// FI-04 caught 3/6 = 0.5 < 0.8 → DETECTOR REGRESSION → escalate, never retire.
// act-abstain is a capability eval: 2 runs, disc=0 → too few runs to retire.
const history = `fault:FI-01 4 4
fault:FI-02 4 4
fault:FI-03 4 4
fault:FI-04 6 3
act-abstain:abstention 2 2`;
const tools = { ctx_execute: async () => history };
const r = await runScript(new URL("../skills/code-mode-saved/scripts/eval_select.js", import.meta.url).pathname, { budgetFraction: 0.2 }, tools);
assert(r.healthMonitors.some((x) => x.startsWith("fault:FI-01")), "always-caught fault eval listed as healthy monitor");
assert(r.escalate.includes("fault:FI-04"), "flaky detector (caught=0.5) escalates, not selected");
assert(!r.retired.some((x) => x.startsWith("act-abstain")), "capability eval under 5 runs is too-few-runs, not retired");
assert(r.tooFewRuns.some((x) => x.startsWith("act-abstain")), "under-sampled capability eval flagged for more data");
console.log("PASS eval_select: health monitors exempt (caught≥0.8), regression escalates, retire needs ≥5 runs");
