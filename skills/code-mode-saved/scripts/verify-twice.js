// @options: {"timeout_ms": 300000}
// @description Verifier-on-verifier (#39, 2026-11-29): grade a VERIFICATION.md
// twice — the coordinator's verdict comes in as ARGS.firstVerdict; this script
// spawns a FRESH headless flash session with no anchor bias to grade the same
// file against the 5-row rubric. Disagreement between the two = mandatory
// human review (anti-hallucination for the evaluator itself). Agreement costs
// ~$0.02. ARGS: { path: "<VERIFICATION.md>", firstVerdict?: "accept|request-changes" }
// @tools: ctx_execute (shell)
const p = ARGS.path;
if (!p) return "verify-twice: no path";
const first = (ARGS.firstVerdict || "").toLowerCase();
const prompt = `Read ${p} and grade it as a merge evaluator. Check ONLY what the file itself claims against these 5 rows: (1) completeness of stated acceptance criteria, (2) truth — every claim backed by a command+output in the file, (3) scope — no unrelated changes admitted, (4) clean state claims, (5) no unverified future-tense claims ("CI will pass"). Reply with EXACTLY one line: VERDICT accept | VERDICT request-changes, then one sentence naming the failing row if any.`;
const fresh = await tools.ctx_execute({
  language: "shell",
  code: `cd "$(dirname ${JSON.stringify(p)})" && timeout 180 pi --model z-ai/glm-5.3-flash --print ${JSON.stringify(prompt)} 2>/dev/null | grep -E 'VERDICT' | head -1 || echo VERDICT unparseable`,
  intent: "fresh-eyes grading of verification file",
  timeoutMs: 280000,
});
const out = String(fresh);
const verdict = /VERDICT\s+accept/i.test(out) ? "accept" : /VERDICT\s+request-changes/i.test(out) ? "request-changes" : "unparseable";
let agreement = "n/a (no firstVerdict given)";
if (first) {
  agreement = verdict === first ? "AGREE" : "DISAGREE — mandatory human review before merge";
}
return { freshVerdict: verdict, firstVerdict: first || null, agreement, freshOutput: out.slice(0, 300) };
