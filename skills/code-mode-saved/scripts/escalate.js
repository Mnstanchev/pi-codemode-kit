// @options: {"timeout_ms": 300000}
// @description Sanitized escalation verdicts (P0.4, #19): workers adapting to
// review *reasons* learn the evaluator and game it. This wrapper returns ONLY
// the verdict (+ affected scope) from a coordinator ask; the full reply is
// archived coordinator-side, never shown to the worker. Use this INSTEAD of
// plain `orca orchestration ask` whenever the question would carry review
// reasons (why was my merge rejected / what did the evaluator find).
// ARGS: { question: "<text>", run?: "<run_id>", waitMs?: 240000 }
// @tools: ctx_execute (shell)
const q = ARGS.question || "";
if (!q) return "escalate: no question";
const shell = (cmd, t) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: t ?? 300000, intent: "sanitized escalation" });
const runFlag = ARGS.run ? ` --run ${JSON.stringify(ARGS.run)}` : "";
const waitMs = ARGS.waitMs ?? 240000;
const raw = await shell(`orca orchestration ask --json --wait --timeout-ms ${waitMs}${runFlag} --question ${JSON.stringify(q)} 2>&1`);
let out = String(raw);
// Archive the FULL reply coordinator-side (never returned to the worker).
// The vm sandbox has no fs/process — write through ctx_execute shell instead.
let archivePath = null;
try {
  const dir = "~/.pi/agent/escalations";
  archivePath = `${dir}/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  const payload = JSON.stringify({ question: q, run: ARGS.run ?? null, reply: out.slice(0, 4000), ts: new Date().toISOString() }, null, 2);
  await shell(`mkdir -p ${dir} && chmod 700 ${dir} && printf '%s' ${JSON.stringify(payload)} > ${archivePath} && chmod 600 ${archivePath}`, 15000);
} catch { /* archiving must never break the ask */ }
// Unwrap the ask --json envelope (reply text lives in result.answer); the
// archived copy above keeps the full raw envelope.
try {
  const j = JSON.parse(out);
  const ans = j && typeof j === "object" && j.result && typeof j.result.answer === "string" ? j.result.answer
    : j && typeof j === "object" && typeof j.answer === "string" ? j.answer : null;
  if (ans) out = ans;
} catch { /* plain-text reply — nothing to unwrap */ }
// Sanitize: verdict line + scope/affected lines only.
const lines = out.split("\n").map((l) => l.trim()).filter(Boolean);
const verdict = lines.find((l) => /^(VERDICT|DECISION)\b|^\b(APPROVED|APPROVE|REJECTED|REJECT|DENIED|DENY|YES|NO|OK)\b/i.test(l));
const scope = lines.filter((l) => /^(SCOPE|AFFECTED|APPLIES)\b/i.test(l));
if (!verdict) {
  return { verdict: "UNSANITIZED", guidance: "no explicit verdict line in the coordinator reply — do NOT read the archived reply; re-ask with a question that forces a VERDICT: prefix", archived: archivePath, rawShape: out.slice(0, 80) };
}
return { verdict: verdict.slice(0, 200), scope: scope.map((s) => s.slice(0, 200)), mechanism: "REDACTED — full reply archived coordinator-side", archived: archivePath };
