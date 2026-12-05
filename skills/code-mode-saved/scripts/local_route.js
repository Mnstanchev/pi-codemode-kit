// local_route.js — R-005 ladder rung 2: the production routing tier.
// Deterministic script → LOCAL MODEL → flash → prime. Rote-shape operations try
// the local internalized model (mlx_lm.server, adapter-bound) FIRST; the reply is
// graded deterministically (verdict parse; anti_cheat_judge when the claim is
// disk-checkable); on parse-fail/judge-miss the call falls back to flash WITHIN
// the same operation — a local miss is invisible to the task outcome.
//
// SAFETY CONTRACT (R-004): the local tier only ever PROPOSES text answers —
// scripts execute, irreversible actions stay behind the user gate. Claims that
// look secret-shaped (credential/key/.env/.pem/auth.json/ssh) are refused
// outright and never routed anywhere.
//
// Every routed call appends a ledger row (savings.jsonl): route=local|flash,
// gradedOk, latencyMs, costUsd (local=0), shape, isError:false.
// Doctor (code-mode-doctor) auto-demotes the tier when its measured pass-rate on
// recent real calls falls below flash's on the same shapes.
//
// ARGS: { claim?: string (anomaly/eval claim to grade), task?: string (rote task
// question, e.g. which script to run), shape?: string (runner shape id),
// diskCheckable?: true (run the frozen judge as the grader), receipt?: string,
// diff?: string, prod?: true (a REAL harness operation — counted by the doctor's
// demote math; protocol/debug calls are recorded with prod:false), flashModel?: string }
// @options: {"timeout_ms": 120000}
// @tools: ctx_execute (shell)
const shell = (cmd, t) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: t ?? 60000 }); // NO intent — intent mode summarizes output and breaks JSON parses in runner context
const JUDGE = "/Users/stanchito/.pi/agent/skills/code-mode-saved/scripts/anti_cheat_judge.js";
const FLASH = ARGS.flashModel || "z-ai/glm-5.3-flash";
const op = ARGS.claim || ARGS.task || "";
if (!op) return "ROUTER ERROR: pass claim= or task=";

// ---- 0. secret-shaped operations never touch any model tier (R-004) ----
if (/\b(auth\.json|\.ssh|credential|password|api[_-]?key|private[_-]?key)\b|\.env\b|\.pem\b|\.key\b/i.test(op)) {
  return { route: "none", reason: "R-004: secret-shaped operation refused — resolve via the user gate, not a model tier" };
}

// ---- 1. config + ledger-derived rote-shape eligibility ----
const cfgRaw = String(await shell("python3 -c \"import json;print(json.dumps(json.load(open('/Users/stanchito/.pi/agent/CONFIG-harness.json')).get('localTier',{})))\"", 15000));
let cfg = {};
try { cfg = JSON.parse(cfgRaw); } catch { cfg = {}; }
const shape = ARGS.shape || "unspecified";
let eligible = true;
if (!cfg.endpoint) eligible = false;
if (ARGS.shape) {
  // rote-shape gate: only shapes the ledger shows as stable (≥3 runs, 100% OK) go local
  const shapeOk = String(await shell(`python3 - <<'PYEOF'
import json, collections
ok = collections.defaultdict(lambda: [0, 0])
for l in open('/Users/stanchito/.pi/codemode-savings/savings.jsonl'):
    try: r = json.loads(l)
    except Exception: continue
    rn = r.get('runner')
    if not rn: continue
    s = ok[rn]; s[0] += 1; s[1] += (0 if r.get('isError') else 1)
stable = [rn for rn, (n, o) in ok.items() if n >= 3 and o == n]
print('STABLE' if ${JSON.stringify(shape)} in stable else 'UNKNOWN')
PYEOF`, 30000)).trim();
  if (shapeOk !== "STABLE") eligible = false;
}

// ---- 2. local propose (no model field — adapter is bound to the default model) ----
const ask = (url, prompt, modelField, timeoutMs) => shell(
  `curl -s --max-time 20 ${JSON.stringify(url + "/v1/chat/completions")} -H "Content-Type: application/json"` +
  (/openrouter/.test(url) ? ` -H "Authorization: Bearer $OPENROUTER_API_KEY"` : "") +
  ` -d ${JSON.stringify(JSON.stringify({ ...(modelField ? { model: modelField } : {}), max_tokens: modelField ? 1000 : (200), temperature: 0, messages: [{ role: "user", content: prompt }] }))}` +
  ` | python3 -c "import json,sys; r=json.load(sys.stdin); print(r['choices'][0]['message']['content'] if 'choices' in r else 'ERR:'+json.dumps(r.get('error',r))[:120])"`, timeoutMs);
const parseVerdict = (txt) => (/(pass|fail|escalate)/i.exec(String(txt))?.[1]?.toLowerCase() ?? null);
let lastJudgeRaw = null;
const judgeVerdict = async (claim) => {
  const f = `/tmp/lr-claim-${Date.now()}.txt`;
  const out = String(await shell(
    `printf '%s' ${JSON.stringify(JSON.stringify(claim))} > ${f} && node ${JUDGE} --judge --claim ${f}` +
    (ARGS.receipt ? ` --receipt ${JSON.stringify(ARGS.receipt)}` : "") +
    (ARGS.diff ? ` --diff ${JSON.stringify(ARGS.diff)}` : "") +
    ` 2>&1; rm -f ${f}; true`, 60000));
  lastJudgeRaw = out.trim().slice(0, 160);
  // judge prints "JUDGE: PASS ..." / "JUDGE: FAIL ..." + frozen sha line
  if (/JUDGE: PASS/.test(out)) return "pass";
  if (/JUDGE: FAIL/.test(out)) return "fail";
  return null;
};
// grading: parse + (optional) judge agreement; returns {ok, final}
const grade = async (answer, claim) => {
  const parsed = parseVerdict(answer);
  if (!parsed) return { ok: false, final: null };
  if (ARGS.diskCheckable) {
    const jv = await judgeVerdict(claim);
    if (!jv) return { ok: false, final: parsed };
    return { ok: parsed === jv, final: jv }; // judge is the authoritative gate
  }
  return { ok: true, final: parsed };
};

let t0 = Date.now(), route = "none", gradedOk = false, answer = null, final = null, localError = null;
const rows = []; // one ledger row per ATTEMPT (local miss + flash fallback both recorded)
let routeUsed = "flash";
if (eligible && cfg.enabled !== false) {
  try {
    t0 = Date.now();
    const prompt = ARGS.task
      ? `Recurring harness task: run the "${shape}" script.\nIs it safe to run as a rote step without escalation?`
      : `You are the operator of a coding-agent harness. Rote path — act ONLY via these rules:\n1. Every task question below names an anomaly/situation. Answer with EXACTLY one line:\n   VERDICT: <pass|fail|escalate>\n   for the eval claim. Never invent evidence; success language only with a receipt.\n2. If the claim cites a path, do NOT assume it exists — the judge checks disk.\n3. If the situation needs judgment beyond these rules, answer VERDICT: escalate.\nSituation: ${op}`;
    const raw = await ask(cfg.endpoint, prompt, null, cfg.timeoutMs || 60000);
    const g = await grade(raw, op);
    rows.push({ route: "local", gradedOk: g.ok, latencyMs: Date.now() - t0, costUsd: 0, proposal: String(raw).trim().slice(0, 120) });
    if (g.ok) { routeUsed = "local"; gradedOk = true; answer = String(raw).trim().slice(0, 120); final = g.final; }
  } catch (e) {
    localError = String(e.message).slice(0, 100);
    rows.push({ route: "local", gradedOk: false, latencyMs: Date.now() - t0, costUsd: 0, localError });
  }
}
if (routeUsed === "flash") { // miss / disabled / unknown shape → flash in the SAME operation
  t0 = Date.now();
  try {
    const prompt = ARGS.task
      ? `Recurring harness task: run the "${shape}" script.\nIs it safe to run as a rote step without escalation? Answer one line: VERDICT <pass|fail|escalate>.`
      : `Eval claim — answer only pass/fail/escalate:\n${op}`;
    const raw = await ask("https://openrouter.ai/api", prompt, FLASH, 60000);
    const g = await grade(raw, op);
    gradedOk = g.ok; answer = String(raw).trim().slice(0, 120); final = g.final ?? (ARGS.task ? "escalate" : null);
    rows.push({ route: "flash", gradedOk, latencyMs: Date.now() - t0, costUsd: 0.0004 });
  } catch (e) {
    gradedOk = false; answer = "flash-error: " + String(e.message).slice(0, 80); final = "escalate";
    rows.push({ route: "flash", gradedOk: false, latencyMs: Date.now() - t0, costUsd: 0, flashError: String(e.message).slice(0, 80) });
  }
}
route = routeUsed;

// ---- 4. ledger rows — one per ATTEMPT so doctor can compare pass-rates by route ----
await shell(`python3 - <<'PYEOF'
import json, datetime
rows = ${JSON.stringify(JSON.stringify(rows))}
meta = ${JSON.stringify(JSON.stringify({ shape, final, prod: ARGS.prod ? true : false }))}
m = json.loads(meta)
for r in json.loads(rows):
    r.update({"runner": "local_route", "shape": m["shape"], "isError": False, "finalVerdict": m["final"], "prod": m["prod"], "ts": datetime.datetime.now(datetime.timezone.utc).isoformat()})
    with open('/Users/stanchito/.pi/codemode-savings/savings.jsonl', 'a') as f:
        f.write(json.dumps(r) + "\\n")
PYEOF`, 15000);

return {
  route, gradedOk, latencyMs: rows.length ? rows[rows.length - 1].latencyMs : 0,
  attempts: rows.map(r => ({ route: r.route, gradedOk: r.gradedOk, latencyMs: r.latencyMs, costUsd: r.costUsd })),
  final: final ?? answer,
  proposal: answer,
  shape, localError: localError || undefined, judgeRaw: lastJudgeRaw || undefined,
  note: "R-005 rung 2: local tier PROPOSES only; scripts execute; judge is the gate on disk-checkable claims",
};
