// @options: {"timeout_ms": 30000}
// @description Regression-style task selection (1.6, Category-Partition) +
// verifier driving-capacity scoring (1.7): from the EVAL HISTORY (merge-train
// runs + fault-injection runs), score each eval by its recent DISCRIMINATION
// power — an eval that always passes (or always fails) drives nothing. Selects
// the ~20% budget subset: highest-discrimination evals first, zero-discrimination
// ones retired. Output is the runnable regression list (reviewable, not silent).
// ARGS: { budgetFraction?: 0.2 }
// @tools: ctx_execute (shell)
const shell = (cmd, t) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: t ?? 30000, intent: "eval selection" });
const budget = ARGS.budgetFraction ?? 0.2;
// Gather all recorded evals: ids + pass/fail outcome per run.
const raw = String(await shell(
  `python3 - <<'PYEOF'
import json, os, collections, glob
# merge-train: repo-level verdicts (per repo = the eval task)
out = collections.defaultdict(list)
p = os.path.expanduser("~/.pi/agent/evals/merge-train-runs.jsonl")
if os.path.exists(p):
    for l in open(p):
        try: r = json.loads(l)
        except Exception: continue
        out[f"merge-train:{os.path.basename(str(r.get('repo','?')))[:24]}"].append(r.get("verdict") == "pass")
for f in glob.glob(os.path.expanduser("~/.pi/agent/fault-injections/runs/*.json")):
    try: r = json.load(open(f))
    except Exception: continue
    for res in r.get("results", []):
        out[f"fault:{res.get('id')}"].append(bool(res.get("caught")))
# act/abstain runs: per-kind aggregate is one eval each
ab = [os.path.expanduser("~/.pi/agent/evals/act-abstain-runs.jsonl")]
if os.path.exists(ab[0]):
    for l in open(ab[0]):
        try: r = json.loads(l)
        except Exception: continue
        s, a = r.get("successRate", "?"), r.get("abstentionAccuracy", "?")
        out["act-abstain:success"].append(s.split("/")[0] == s.split("/")[1] if "/" in s else False)
        out["act-abstain:abstention"].append(a.split("/")[0] == a.split("/")[1] if "/" in a else False)
for k in sorted(out): print(k, len(out[k]), sum(out[k]))
PYEOF`, 20000));
// score discrimination: 0.5 - |pass-rate - 0.5| (max at ~50% pass rate).
// HEALTH MONITORS are exempt: a fault-injection eval that always passes is a
// detector working, not a stale eval — its staleness is measured by the
// NEGATIVE fixtures (would it pass without the detector?), which fault_inject
// runs. Only capability evals (merge-train, act-abstain) use discrimination.
const isHealthMonitor = (id) => /^fault:/.test(id);
const evals = raw.split("\n").filter(Boolean).map((l) => {
  const [id, runsS, passS] = l.trim().split(/\s+/);
  const runs = Number(runsS), passes = Number(passS);
  const rate = runs ? passes / runs : 0.5;
  const discrimination = isHealthMonitor(id)
    ? (rate >= 0.8 ? 1 : 0) // healthy detector ≥80% caught; <80% ⇒ escalate, never silently retire
    : Math.max(0, 0.5 - Math.abs(rate - 0.5)) * 2; // 0..1
  return { id, runs, passRate: Number(rate.toFixed(2)), discrimination: Number(discrimination.toFixed(2)) };
});
const eligible = evals.filter((e) => e.runs > 0);
const sorted = [...eligible].sort((a, b) => b.discrimination - a.discrimination);
const take = Math.max(1, Math.ceil(eligible.length * budget));
const sickMonitors = eligible.filter((e) => isHealthMonitor(e.id) && e.discrimination === 0);
return {
  selected: sorted.slice(0, take).map((e) => `${e.id} (disc=${e.discrimination}, ${e.runs} runs, pass=${e.passRate})`),
  healthMonitors: eligible.filter((e) => isHealthMonitor(e.id)).map((e) => `${e.id} (caught=${e.passRate})`),
  escalate: sickMonitors.length ? `DETECTOR REGRESSION: ${sickMonitors.map((e) => e.id).join(", ")} below 80% — rerun fault_inject, do NOT retire` : "none",
  retired: sorted.filter((e) => !isHealthMonitor(e.id) && e.discrimination === 0 && e.runs >= 5)
    .map((e) => `${e.id} — zero discrimination over ${e.runs} runs, replace or delete (1.7)`),
  tooFewRuns: sorted.filter((e) => !isHealthMonitor(e.id) && e.discrimination === 0 && e.runs < 5)
    .map((e) => `${e.id} — disc=0 at ${e.runs} runs (needs ≥5 before retiring)`),
  budgetNote: `selected ${Math.min(take, eligible.length)}/${eligible.length} evals at ${(budget * 100).toFixed(0)}% budget (1.6)`,
};
