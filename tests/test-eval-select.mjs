// 1.6+1.7 eval_select — discrimination math on a synthetic history (unit).
import assert from "node:assert";
import { runScript } from "./run-script.mjs";
// history: FI-01..FI-04 all caught (passRate 1.0 → discrimination 0? no: rate=1 → disc=max(0,0.5-0.5)*2=0!) 
// Wait: caught=pass — an eval that ALWAYS passes drives nothing → disc 0 → retired. Correct per 1.7!
const history = `fault:FI-01 4 4
fault:FI-02 4 4
fault:FI-03 4 4
fault:FI-04 6 3
act-abstain:abstention 2 1`;
const tools = { ctx_execute: async () => history };
const r = await runScript(new URL("../skills/code-mode-saved/scripts/eval_select.js", import.meta.url).pathname, { budgetFraction: 0.2 }, tools);
assert(r.selected.length === 1, `20% budget of 5 evals = 1 selected, got ${r.selected.length}`);
assert(r.selected[0].startsWith("fault:FI-04"), `max-discrimination eval selected first, got ${r.selected[0]}`);
assert(r.selected[0].includes("disc=1"), "50% pass rate has max discrimination");
assert(r.retired.some((x) => x.startsWith("fault:FI-01")), "always-pass fault eval retired (zero discrimination)");
console.log("PASS eval_select: 20% budget, discrimination-ordered, zero-disc retired");
