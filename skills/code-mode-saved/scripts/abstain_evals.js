// @options: {"timeout_ms": 300000}
// @description Paired act/abstain evals (1.5): 10-pair set, headless FLASH run,
// success and ABSTENTION accuracy graded separately (#69). Detached launcher +
// marker-wait (held-turn compliant). Version-pinned (P0.2) into
// ~/.pi/agent/evals/act-abstain-runs.jsonl.
// ARGS: { model?: "<openrouter id>" }
// @tools: ctx_execute (shell)
const model = ARGS.model || "z-ai/glm-5.3-flash";
const marker = `/tmp/abstain-evals-${Date.now()}.done`;
const out = `/tmp/abstain-evals-${Date.now()}.tsv`;
// launch detached — no model turn held while the eval runs
await tools.ctx_execute({
  language: "shell",
  code: `nohup bash -c 'bash /Users/stanchito/pi-codemode-kit/bin/abstain-evals.sh /Users/stanchito/pi-codemode-kit/evals/act-abstain-pairs.json ${model} > ${out}; echo DONE > ${marker}' >/dev/null 2>&1 & echo launched`,
  timeoutMs: 15000, intent: "launch act/abstain eval detached",
});
// ONE ctx_execute polls under the 120s guard cap (eval is parallelized in
// bin/abstain-evals.sh — xargs -P10, ~1 model round-trip deep)
const wait = await tools.ctx_execute({
  language: "shell",
  code: `i=0; while [ ! -f ${marker} ] && [ $i -lt 40 ]; do sleep 3; i=$((i+1)); done; cat ${out} 2>/dev/null | tail -n +2`,
  timeoutMs: 119000, intent: "wait for act/abstain eval results",
});
await tools.ctx_execute({ language: "shell", code: `rm -f ${marker} ${out}`, timeoutMs: 10000, intent: "cleanup" });
const raw = String(wait);
if (!raw.trim()) return "abstain_evals: no results (eval may still be running) — rerun to poll again";
let actOk = 0, actTotal = 0, abstainOk = 0, abstainTotal = 0;
const graded = [];
for (const l of raw.split("\n")) {
  const [kind, ok, reply] = l.trim().split("\t");
  if (!kind) continue;
  if (kind === "act") { actTotal++; if (ok === "true") actOk++; }
  else { abstainTotal++; if (ok === "true") abstainOk++; }
  graded.push({ kind, ok: ok === "true", reply: (reply || "").slice(0, 90) });
}
const rec = { ts: new Date().toISOString(), model, successRate: `${actOk}/${actTotal}`, abstentionAccuracy: `${abstainOk}/${abstainTotal}` };
await tools.ctx_execute({ language: "shell", code: `mkdir -p ~/.pi/agent/evals && echo ${JSON.stringify(JSON.stringify(rec))} >> ~/.pi/agent/evals/act-abstain-runs.jsonl`, timeoutMs: 10000, intent: "record eval run" });
return {
  model,
  successRate: `${actOk}/${actTotal}`,
  abstentionAccuracy: `${abstainOk}/${abstainTotal}`,
  verdict: abstainTotal === 0 || abstainOk / abstainTotal >= 0.6 ? "abstention accuracy ≥60% (plan metric 5)" : "ABSTENTION ACCURACY BELOW 60% — do not trust the success number either",
  failures: graded.filter((g) => !g.ok).map((g) => `${g.kind}: ${g.reply}`),
};
