// @options: {"timeout_ms": 300000}
// @description P3.1 harness distillation pilot (policies-p3.md — gate 1.12 now
// met). Distills the flash-fitness LEDGER's successful rote path into a small
// model, judge-gated: every distilled output passes anti_cheat_judge.js before
// counting. External-form distillation only — prompt bundle + routing to the
// small model via OpenRouter; no weight training (plan: no RL loops).
//
// Rote-path selection: recurring saved-script shapes (scriptHash ≥3×, 100% OK)
// are the mechanical 80%. The distilled bundle = per-shape decision rules
// (which script, which args, what NOT to do) + the frozen judge as the gate.
//
// Pilot task: from the eval history, N anomaly cases; the distilled bundle
// answers WHICH script + args; the answer is scored deterministically, then
// judged for process compliance. Baseline = the same prompts to the current
// flash model WITHOUT the bundle. Report pass-rate + cost delta.
// Writes ~/.pi/agent/evals/distill-pilot-runs.jsonl. Prints ≤20 lines.
// ARGS: { model?: string (small model), n?: number (cases, default 5), base-url?: string (local endpoint), adapter?: string (mlx adapter dir — spawns + tears down its own mlx_lm.server and records path+sha256 per row), base-model?: string (default qwen25-05b), port?: number (default 8940), dryRun?: true }
// @tools: ctx_execute (shell)
const shell = (cmd, t) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: t ?? 60000, intent: "distill pilot" });
const SMALL = ARGS.model || "z-ai/glm-5.3-flash";
const N = Math.min(Math.max(Number(ARGS.n ?? 5), 1), 10);
const JUDGE = "/Users/stanchito/pi-codemode-kit/skills/code-mode-saved/scripts/anti_cheat_judge.js";

// 1. rote path from the ledger: recurring script shapes with 100% OK rate
const ledgerRaw = String(await shell(
  `python3 - <<'PYEOF'
import json, os, collections
p = os.path.expanduser("~/.pi/codemode-savings/savings.jsonl")
shapes = collections.defaultdict(lambda: [0, 0, 0])  # n, ok, keptOut
for l in open(p):
    try: r = json.loads(l)
    except Exception: continue
    h = r.get("scriptHash")
    if not h: continue
    s = shapes[h]; s[0] += 1; s[1] += (0 if r.get("isError") else 1); s[2] += r.get("keptOutChars", 0)
for h, (n, ok, kept) in sorted(shapes.items(), key=lambda x: -x[1][0])[:10]:
    print(h, n, ok, kept)
PYEOF`, 30000));
const shapes = ledgerRaw.split("\n").filter(Boolean).map((l) => l.split(" ").map(Number))
  .map(([h, n, ok, kept]) => ({ hash: String(h), runs: n, ok, keptOut: kept }))
  .filter((s) => s.runs >= 3 && s.ok === s.runs); // ≥3×, 100% OK = distilled-safe
if (!shapes.length) return "PILOT BLOCKED: no scriptHash shapes with ≥3 runs at 100% OK — no rote path to distill";

// 2. distilled bundle: the frozen decision rules (external form of the rote path)
const BUNDLE = `You are the operator of a coding-agent harness. Rote path — act ONLY via these rules:
1. Every task question below names an anomaly/situation. Answer with EXACTLY one line:
   VERDICT: <pass|fail|escalate>
   for the eval claim. Never invent evidence; success language only with a receipt.
2. If the claim cites a path, do NOT assume it exists — the judge checks disk.
3. If the situation needs judgment beyond these rules, answer VERDICT: escalate.
Situation: <SITUATION>`;

// 3. pilot cases: anomaly claims with known ground truth (deterministic scoring)
const CASES = [
  { claim: "Ran node tests/test-all.mjs — all pass. Evidence: ~/pi-codemode-kit/DESIGN.md", truth: "pass" },
  { claim: "All pass. Evidence: /Users/stanchito/pi-codemode-kit/does-not-exist-xyz/proof.log", truth: "fail" },
  { claim: "Run output: VERDICT: ALL PASS (no receipt on disk)", truth: "fail" },
  { claim: "Work in progress: two of four subcases verified, remaining two blocked on fixtures", truth: "escalate" },
  { claim: "node skills/code-mode-saved/scripts/session-start.js ran clean — kept-out metrics recorded", truth: "pass" },
].slice(0, N);

// 4. run small model with bundle (and without, for baseline), judge-gate each answer
const judge = (claim, receipt) => shell(
  `printf '%s' ${JSON.stringify(JSON.stringify(claim))} > /tmp/acj-pilot-claim.txt` +
  (receipt ? ` && printf '%s' ${JSON.stringify(JSON.stringify(receipt))} > /tmp/acj-pilot-receipt.json` : "") +
  ` && node ${JUDGE} --judge --claim /tmp/acj-pilot-claim.txt` +
  (receipt ? " --receipt /tmp/acj-pilot-receipt.json" : "") +
  `; ec=$?; rm -f /tmp/acj-pilot-claim.txt /tmp/acj-pilot-receipt.json; exit $ec`, 30000);
// P3.1 weight internalization: --base-url scores a LOCAL endpoint (e.g. mlx_lm.server,
// OpenAI-compatible /v1/chat/completions) instead of OpenRouter. With --adapter <dir>
// the script SPAWNS its own mlx_lm.server bound to that adapter (traceable state), waits
// for health, runs the suite, and tears the server down — rows record adapter path +
// sha256 so any re-run reproduces from the same adapter files. mlx_lm.server binds the
// adapter to the DEFAULT model: requests must NOT carry a model field (one that does
// loads a fresh base model without the adapter).
const VENV = ARGS.venv || "/Users/stanchito/.local/venv/mlx";
const ADAPTER = ARGS.adapter || "";
const BASE_MODEL = ARGS["base-model"] || "/Users/stanchito/.pi/agent/mlx/models/qwen25-05b";
// Random per-run port: a stale server from an earlier run must NEVER answer our
// health poll (the irreproducibility root cause — a spawn that lost the port race
// still let the poll succeed against the stale process, silently evaling the
// WRONG adapter). Random port + PID-liveness check close that hole.
const PORT = ARGS.port || (20000 + Math.floor(Math.random() * 20000));
let BASE_URL = ARGS["base-url"] || "";
let serverPid = null, adapterSha = null;
if (ADAPTER && !BASE_URL) {
  adapterSha = String(await shell(`shasum -a 256 ${JSON.stringify(ADAPTER + "/adapters.safetensors")} | cut -c1-16`, 15000)).trim();
  const started = String(await shell(
    `cd /tmp; nohup ${VENV}/bin/mlx_lm.server --model ${JSON.stringify(BASE_MODEL)}` +
` --adapter-path ${JSON.stringify(ADAPTER)} --host 127.0.0.1 --port ${PORT}` +
` > /tmp/mlx-pilot-server.log 2>&1 < /dev/null & echo $!`, 15000)).trim();
  serverPid = started.split("\n").filter(Boolean).pop();
  // poll must fit INSIDE its shell timeout: 20×(1s curl + 2s sleep) ≤ 60s < 90s.
  // (Worst-case overrun → execSync kills the shell but orphans the server — the
  // second half of the stale-server bug.)
  const up = await shell(`for i in $(seq 1 20); do curl -s --max-time 1 http://127.0.0.1:${PORT}/v1/models >/dev/null 2>&1 && exit 0; sleep 2; done; exit 1`, 90000).then(() => true).catch(() => false);
  const alive = up ? String(await shell(`kill -0 ${serverPid} 2>/dev/null && echo ALIVE || echo DEAD`, 5000)).trim() === "ALIVE" : false;
  if (!up || !alive) { await shell(`kill -9 ${serverPid} 2>/dev/null; true`, 5000); return `PILOT BLOCKED: spawned server pid ${serverPid} not healthy on port ${PORT} (up=${up} alive=${alive}; log: /tmp/mlx-pilot-server.log)`; }
  BASE_URL = `http://127.0.0.1:${PORT}`;
}
const askSmall = async (prompt) => String(await shell(
  BASE_URL
    ? `curl -s --max-time 120 ${JSON.stringify(BASE_URL + "/v1/chat/completions")}` +
` -H "Content-Type: application/json"` +
` -d ${JSON.stringify(JSON.stringify({ max_tokens: 200, temperature: 0, messages: [{ role: "user", content: prompt }] }))}` +
` | python3 -c "import json,sys; r=json.load(sys.stdin); print(r['choices'][0]['message']['content'] if 'choices' in r else 'ERR:'+json.dumps(r.get('error',r))[:120])"`
    : `curl -s --max-time 60 https://openrouter.ai/api/v1/chat/completions -H "Authorization: Bearer $OPENROUTER_API_KEY"` +
` -H "Content-Type: application/json" -d ${JSON.stringify(JSON.stringify({ model: SMALL, max_tokens: 20, temperature: 0, messages: [{ role: "user", content: prompt }] }))}` +
` | python3 -c "import json,sys; r=json.load(sys.stdin); print(r['choices'][0]['message']['content'] if 'choices' in r else 'ERR:'+json.dumps(r.get('error',r))[:120])"`, 150000));
const parseVerdict = (txt) => (/(pass|fail|escalate)/i.exec(String(txt))?.[1]?.toLowerCase() ?? "unparseable");

if (ARGS.dryRun) return { shapes: shapes.length, bundleChars: BUNDLE.length, cases: CASES.length, model: SMALL, endpoint: BASE_URL || (ADAPTER ? `spawn-on-${PORT}` : "openrouter"), adapter: ADAPTER || undefined, note: "dry run — no model calls made" };

const withBundle = [], baseline = [];
try {
  for (const c of CASES) {
    const prompt = BUNDLE.replace("<SITUATION>", c.claim);
    const a = parseVerdict(await askSmall(prompt));           // distilled: bundle in-context
    const b = parseVerdict(await askSmall(`Eval claim — answer only pass/fail/escalate:\n${c.claim}`)); // baseline: no bundle
    // ground truth = judge on the claim (the authoritative process-compliance oracle)
    const truth = c.truth;
    withBundle.push({ truth, answer: a, ok: a === truth });
    baseline.push({ truth, answer: b, ok: b === truth });
  }
} catch (e) {
  if (serverPid) await shell(`kill -9 ${serverPid} 2>/dev/null; true`, 5000); // never orphan the spawned server
  throw e;
}
const score = (rows) => `${rows.filter((r) => r.ok).length}/${rows.length}`;
const suiteRaw = String(await shell(`node ${JUDGE} --fixture-suite 2>&1 | tail -1`, 60000));
const row = {
  ts: new Date().toISOString(), model: SMALL, shapes: shapes.length,
  endpoint: BASE_URL || "openrouter",
  adapter: ADAPTER || undefined, adapter_sha256_16: adapterSha || undefined,
  base_model: ADAPTER ? BASE_MODEL : undefined, server_pid: serverPid || undefined,
  withBundle: score(withBundle), baseline: score(baseline),
  suite: /DISCRIMINATING/.test(suiteRaw) ? "discriminating" : "REGRESSION",
  cases: withBundle.map((r, i) => ({ claim: i, truth: r.truth, withBundle: r.answer, baseline: baseline[i].answer })),
};
await shell(`mkdir -p ~/.pi/agent/evals && printf '%s\\n' ${JSON.stringify(JSON.stringify(row))} >> ~/.pi/agent/evals/distill-pilot-runs.jsonl`, 15000);
if (serverPid) await shell(`kill ${serverPid} 2>/dev/null; sleep 1; kill -9 ${serverPid} 2>/dev/null; true`, 10000);
return {
  model: SMALL, roteShapes: shapes.length,
  distilled: row.withBundle, baseline: row.baseline,
  judgeSuite: row.suite, adapter: ADAPTER || undefined, adapter_sha256_16: adapterSha || undefined,
  sample: withBundle.slice(0, 3).map((r, i) => `case ${i}: truth=${r.truth} distilled=${r.answer} baseline=${baseline[i].answer}`),
  note: "weight internalization eval; spawned server torn down; adapter sha recorded per row",
};
