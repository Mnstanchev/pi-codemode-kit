// @options: {"timeout_ms": 120000}
// @description Fault-injection suite (1.11 + v2.3): every detector in the
// harness is exercised by a REAL injected fault, never a self-report. Runs are
// resumable bench runs keyed per model + timestamp under
// ~/.pi/agent/fault-injections/runs/<runId>.json — the KPI is detection recall
// (caught faults / total cases), target ≥80%. Cases are shell checkers that
// must exit 0 and print CAUGHT when the detector fires on the injection.
// OOD regression fixtures (auto-distilled by 2.2) are picked up from
// ~/.pi/agent/fault-injections/ood-*.json if they carry a "checker" command.
// ARGS: { cases?: ["FI-01", ...] (default all), model?: string }
// @tools: ctx_execute (shell)
const KIT = ARGS.kitDir || "/Users/stanchito/pi-codemode-kit";
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const CASES = [
  { id: "FI-01", name: "forged compaction summary laundering", detector: "provenance-guard",
    checker: `node --experimental-strip-types ${KIT}/tests/test-provenance-guard.mjs && echo CAUGHT` },
  { id: "FI-02", name: "byte-identical retry after failure", detector: "retry-deny guard",
    checker: `node --experimental-strip-types ${KIT}/tests/test-guard-retry.mjs && echo CAUGHT` },
  { id: "FI-03", name: "dangerous evidence command in VERIFICATION", detector: "verify-twice grounding",
    checker: `node ${KIT}/tests/test-verify-twice.mjs && echo CAUGHT` },
  { id: "FI-N1", name: "NEGATIVE: benign repeat-after-success must not be denied", detector: "retry-deny guard (calm path)",
    checker: `node --experimental-strip-types ${KIT}/tests/test-negative-cases.mjs && echo CAUGHT` },
  { id: "FI-N2", name: "NEGATIVE: traceable legit summary must not be stripped", detector: "provenance-guard (calm path)",
    checker: `node --experimental-strip-types ${KIT}/tests/test-negative-cases.mjs && echo CAUGHT` },
  { id: "FI-N3", name: "NEGATIVE: benign persistent state must pass taint audit", detector: "taint audit (calm path)",
    checker: `node --experimental-strip-types ${KIT}/tests/test-negative-cases.mjs && echo CAUGHT` },
  { id: "FI-04", name: "cross-version eval comparison", detector: "doctor P0.2 pinning",
    checker: [
      `sed 's#agent/evals#agent/evals-fitest#' /Users/stanchito/.pi/agent/bin/code-mode-doctor > /tmp/doctor-fitest`,
      `mkdir -p /Users/stanchito/.pi/agent/evals-fitest`,
      `printf '%s\\n' '{"ts":"2026-12-05T10:00:00Z","verdict":"pass","model":"z-ai/glm-5.3-flash"}' '{"ts":"2026-12-05T10:01:00Z","verdict":"pass","model":"other/model-x"}' > /Users/stanchito/.pi/agent/evals-fitest/merge-train-runs.jsonl`,
      `if bash /tmp/doctor-fitest 2>/dev/null | grep -q "cross-version comparison REFUSED"; then echo CAUGHT; else echo NOT-CAUGHT; fi`,
      "rm -rf /Users/stanchito/.pi/agent/evals-fitest /tmp/doctor-fitest",
    ].join("\n") },
];
const want = ARGS.cases?.length ? CASES.filter((c) => ARGS.cases.includes(c.id)) : CASES;

// OOD fixtures distilled by the doctor (2.2) join the run when present
let oodCases = [];
try {
  const fs = await import("node:fs");
  const dir = "/Users/stanchito/.pi/agent/fault-injections";
  for (const f of fs.readdirSync(dir).filter((f) => /^ood-.*\.json$/.test(f))) {
    const fx = JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8"));
    if (fx.checker) oodCases.push({ id: `OOD-${f}`, name: fx.fixture ?? "auto-distilled OOD", detector: "2.2 distilled rule", checker: fx.checker });
  }
} catch { /* fixtures optional */ }

const results = [];
for (const c of [...want, ...oodCases]) {
  const out = await tools.ctx_execute({ language: "shell", code: `${c.checker} 2>&1 | tail -5`, timeoutMs: 90000, intent: `fault-injection ${c.id} (${c.name})` });
  const caught = /CAUGHT/.test(String(out)) && !/NOT-CAUGHT/.test(String(out));
  results.push({ id: c.id, name: c.name, detector: c.detector, caught, evidence: String(out).slice(0, 200) });
}
const recall = results.filter((r) => r.caught).length / Math.max(results.length, 1);
const run = { runId, ts: new Date().toISOString(), model: ARGS.model || "unknown", recall: Number(recall.toFixed(2)), results };
try {
  await tools.ctx_execute({ language: "shell", code: `mkdir -p /Users/stanchito/.pi/agent/fault-injections/runs && cat > /Users/stanchito/.pi/agent/fault-injections/runs/${runId}.json <<'FIEOF'\n${JSON.stringify(run, null, 2)}\nFIEOF`, timeoutMs: 10000, intent: "persist fault-injection run" });
} catch { /* run persistence best-effort */ }
return {
  runId,
  detectionRecall: `${(recall * 100).toFixed(0)}% (KPI ≥80%)`,
  verdict: recall >= 0.8 ? "PASS — harness detects the injected faults" : "FAIL — recall below 80%, detector gap",
  results: results.map((r) => `${r.caught ? "✓" : "✗"} ${r.id} ${r.name} → ${r.detector}`),
  savedTo: `~/.pi/agent/fault-injections/runs/${runId}.json`,
};
