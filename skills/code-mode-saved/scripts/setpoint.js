// @options: {"timeout_ms": 30000}
// @description v2.5 setpoint controller: routes an operation to its executor by
// RISK tier from CONFIG-harness.json `setpoint.routes`, and (mode=tune) emits
// budget adjustments from measured wall-times in the savings ledger. The guard
// config stays data: every tune is a reviewable CONFIG diff proposal.
//   mode=route (default): ARGS { op: "<command or task>" } → { executor, why }
//   mode=tune:            ARGS {} → suggested timeout overrides per script shape
// @tools: ctx_execute (shell)
const shell = (cmd, t) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: t ?? 30000, intent: "setpoint controller" });
const readCfg = async () => {
  const out = String(await shell(`cat /Users/stanchito/.pi/agent/CONFIG-harness.json`));
  // the saved-runner prefixes ctx_execute output ("exit 0 · NB\n…") — take the JSON
  const start = out.indexOf("{");
  return JSON.parse(out.slice(start));
};

if ((ARGS.mode || "route") === "tune") {
  const sugg = await runSaved("timeout_suggest", { sinceDays: ARGS.sinceDays ?? 14 });
  const runs = sugg?.suggestions ?? sugg?.value?.suggestions ?? [];
  return {
    tune: runs.map((r) => ({ shape: r.runner ?? r.scriptHash, p90: r.p90, suggestedTimeoutMs: r.suggestedTimeoutMs, CONFIGChange: `setpoint.scriptBudgets["${r.runner ?? r.scriptHash}"] = {"timeoutMs": ${r.suggestedTimeoutMs}}` })),
    note: "Apply only after human review — CONFIG-harness.json is a data diff with provenance.",
  };
}

const op = String(ARGS.op ?? "");
if (!op) return "setpoint: no op";
const cfg = await readCfg();
const sp = cfg.setpoint ?? { routes: [], defaultExecutor: "script" };
for (const r of sp.routes ?? []) {
  try { if (new RegExp(r.match, "i").test(op)) return { op: op.slice(0, 80), executor: r.executor, why: r.why ?? r.note ?? null, source: "CONFIG-harness.json setpoint.routes" }; }
  catch { /* bad regex in config = skip */ }
}
return { op: op.slice(0, 80), executor: sp.defaultExecutor ?? "script", why: "no route matched — deterministic default", source: "CONFIG-harness.json setpoint.defaultExecutor" };
