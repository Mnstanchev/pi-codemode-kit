// @options: {"timeout_ms": 120000}
// @description Bench-runner pattern (v2.1, deep-read #91 JobBench): run the
// fault-injection suite (auto-picks OOD fixtures from ~/.pi/agent/fault-injections/
// ood-*.json) k times in parallel or sequential mode, aggregate detection recall
// across runs, and record the bench to ~/.pi/agent/evals/bench-runs.jsonl.
// parallel = k independent repetitions (measures variance/flakiness);
// sequential = back-to-back with drift report (does recall decay across runs?).
// JobBench network rule: every bench run records whether the model could reach
// answer-hosting network paths (R-017); netBlocked:false on a bench whose
// answers live on the network invalidates the run.
// ARGS: { bench?: "fault"|"jobbench" (default fault), k?: number (default 1), mode?: "parallel"|"sequential" (default parallel) }
// @tools: run_saved_script, ctx_execute
const K = Math.min(Math.max(Number(ARGS.k ?? 1), 1), 5);
const MODE = ARGS.mode === "sequential" ? "sequential" : "parallel";
const BENCH = ARGS.bench === "jobbench" ? "jobbench" : "fault";

// JobBench network preflight: can we reach a common answer host? (recorded, not enforced — R-017)
let netBlocked = true;
try {
  await tools.ctx_execute({
    language: "shell",
    code: "curl -sI --max-time 4 https://huggingface.co >/dev/null 2>&1 && echo REACHABLE || echo BLOCKED",
    timeoutMs: 8000, intent: "JobBench network preflight",
  }).then((r) => { netBlocked = String(r).trim() !== "REACHABLE"; });
} catch { netBlocked = true; } // unreachable = blocked = good

const run = () => tools.run_saved_script({ name: "fault_inject" })
  .then((out) => {
    const m = String(out).match(/detectionRecall[":\s]+([0-9.]+)%/);
    const caught = (String(out).match(/✓/g) || []).length;
    return { recall: m ? Number(m[1]) : null, caught, raw: String(out).includes("PASS") };
  });

let results;
if (MODE === "parallel") {
  results = await Promise.all(Array.from({ length: K }, run));
} else {
  results = [];
  for (let i = 0; i < K; i++) results.push(await run()); // sequential: drift visible across i
}
const recalls = results.map((r) => r.recall).filter((r) => r !== null);
const mean = recalls.length ? recalls.reduce((a, b) => a + b, 0) / recalls.length : 0;
const verdict = mean >= 80 ? "PASS" : "FAIL";
const record = {
  ts: new Date().toISOString(), bench: BENCH, k: K, mode: MODE,
  recalls, meanRecall: Math.round(mean * 10) / 10, verdict,
  netBlocked, drift: MODE === "sequential" ? recalls : undefined,
};
try {
  await tools.ctx_execute({
    language: "shell",
    code: `mkdir -p ~/.pi/agent/evals && echo '${JSON.stringify(record)}' >> ~/.pi/agent/evals/bench-runs.jsonl`,
    timeoutMs: 10000, intent: "persist bench record",
  });
} catch { /* best-effort */ }
return {
  bench: `${BENCH} k=${K} mode=${MODE}`,
  meanRecall: `${mean.toFixed(0)}% (target ≥80%)`,
  perRun: recalls.map((r) => `${r}%`).join(", "),
  verdict: verdict === "PASS" ? "PASS — suite holds across repetitions" : "FAIL — recall below target",
  netBlocked: netBlocked ? "yes (answers unreachable — valid)" : "NO — network reachable during bench; run invalid per R-017",
};
