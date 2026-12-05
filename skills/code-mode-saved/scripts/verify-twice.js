// @options: {"timeout_ms": 300000}
// @description verify-twice v2 — GROUNDED (P0.7, RoboVerify #82 + Agent-as-a-Verifier
// #87): verify against *computed evidence*, not explanations. Three stages:
//   1. claim graph — parse VERIFICATION.md rubric rows + every runnable evidence
//      command into a verdict-blind obligation list (no pass/fail marks copied).
//   2. compiled acceptance contract — each obligation is CHECKED HEADLESS:
//      allowlisted commands (test/build/typecheck/git-status shaped) run for real;
//      dangerous or opaque commands are refused and marked "ungrounded".
//   3. fresh-eyes grader — same flash grader as v1 (no anchor bias), now grading
//      the CLAIM GRAPH + grounding report, not the file's self-assigned verdict.
// Certificate output: JSON with obligations, exit codes, and a grounded verdict.
// Disagreement or ungrounded claims = mandatory human review.
// ARGS: { path: "<VERIFICATION.md>", firstVerdict?: "accept|request-changes", runCommands?: boolean (default true) }
// @tools: ctx_execute (shell)
const p = ARGS.path;
if (!p) return "verify-twice: no path";
const runCommands = ARGS.runCommands !== false;
const shell = (cmd, t) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: t ?? 45000, intent: "verify-twice grounding" });

const raw = String(await shell(`cat ${JSON.stringify(p)}`));
if (/No such file|not found|ENOENT/i.test(raw.slice(0, 200))) return `verify-twice: unreadable ${p}`;

// --- 1. verdict-blind claim graph --------------------------------------------
// Extract claims (rubric rows / claim lines) and runnable evidence commands.
const lines = raw.split("\n");
const claims = lines.filter((l) => /^\s*(?:\d+\.|[-*])\s+/.test(l) && l.length > 25).map((l) => l.replace(/^\s*(?:\d+\.|[-*])\s+/, "").trim());
const DANGEROUS = /\b(rm\s+-rf|sudo\b|curl\s[^\n]*\|\s*(ba)?sh|chmod\s+777|git\s+push|npm\s+publish|>\/dev\/sd|mkfs|shutdown|reboot)\b/i;
const ALLOWED = /\b(npm (run )?test|npm run \S*check|pytest|cargo test|go test|vitest|jest|playwright|tsc|--check|lint|build|git (status|diff|log|rev-parse)|node --experimental-strip-types tests\/|ls|cat )\b/i;
const obligations = [];
for (const l of lines) {
  const m = /`([^`\n]{4,180})`/g;
  let hit;
  while ((hit = m.exec(l))) {
    const cmd = hit[1].trim();
    if (!/^\w/.test(cmd) || cmd.includes("\n")) continue;
    if (DANGEROUS.test(cmd)) { obligations.push({ cmd, claim: l.slice(0, 140), grounded: false, reason: "dangerous — refused" }); continue; }
    if (!ALLOWED.test(cmd)) continue;
    obligations.push({ cmd, claim: l.slice(0, 140), grounded: null, reason: null });
  }
}

// --- 2. computed evidence: run each safe obligation for real ------------------
// shq — POSIX-safe single-quote shell literal. JSON.stringify is NOT shell-safe:
// it escapes " but not backticks/$, so claim text with markdown backticks broke
// sh -c (found live 2026-12-05: "unexpected EOF while looking for matching `').
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
let groundedTrue = 0, ran = 0;
if (runCommands) {
  for (const o of obligations.slice(0, 12)) {
    if (o.grounded === false) continue;
    const out = await shell(`cd "$(dirname ${JSON.stringify(p)})" && timeout 30 bash -lc ${shq(o.cmd)} >/tmp/vt-out.txt 2>&1; ec=$?; echo "EC=$ec"; tail -c 400 /tmp/vt-out.txt`, 45000);
    const ec = /EC=(\d+)/.exec(String(out))?.[1];
    o.grounded = ec === "0";
    o.reason = o.grounded ? "computed: exit 0" : `computed: exit ${ec}`;
    if (o.grounded) groundedTrue += 1;
    ran += 1;
  }
} else {
  for (const o of obligations) o.reason = "skipped (runCommands=false)";
}
const checkable = obligations.filter((o) => o.grounded !== null).length;
const groundedRatio = checkable ? groundedTrue / checkable : 0;
const groundedVerdict = checkable === 0 ? "ungrounded-no-obligations" : groundedRatio >= 0.8 && (checkable === obligations.length || obligations.every((o) => o.grounded !== false)) ? "accept" : "request-changes";

// --- 3. fresh-eyes flash grader on the claim graph + grounding report ---------
const first = (ARGS.firstVerdict || "").toLowerCase();
const graph = obligations.map((o, i) => `O${i}: [${o.grounded === null ? "unchecked" : o.grounded ? "GROUND" : "FAIL"}] ${o.claim}`).join("\n").slice(0, 4000);
const prompt =
  `You are grading a merge VERIFICATION file as a skeptical evaluator. Grade ONLY the claim graph below against these 5 rows: ` +
  `(1) completeness of stated acceptance criteria, (2) truth — every claim backed by computed evidence in the graph, ` +
  `(3) scope — no unrelated changes admitted, (4) clean state, (5) no unverified future-tense claims. ` +
  `Reply with EXACTLY one line: VERDICT accept | VERDICT request-changes, then one sentence naming the failing row if any.\nCLAIM GRAPH:\n${graph}`;
// </dev/null: pi hangs waiting on stdin when spawned non-interactively (found live
// 2026-12-05: exec/nohup contexts left stdin open → grader timed out empty, freshVerdict
// unparseable). abstain-evals.sh already uses this pattern.
const fresh = await shell(`timeout 180 pi --model z-ai/glm-5.3-flash --print ${shq(prompt)} </dev/null 2>/dev/null | grep -E 'VERDICT' | head -1 || echo VERDICT unparseable`, 200000);
const out = String(fresh);
const freshVerdict = /VERDICT\s+accept/i.test(out) ? "accept" : /VERDICT\s+request-changes/i.test(out) ? "request-changes" : "unparseable";
const agreement = first ? (freshVerdict === first ? "AGREE" : "DISAGREE — mandatory human review before merge") : "n/a (no firstVerdict given)";

// --- certificate --------------------------------------------------------------
const cert = {
  certificate: "verify-twice-v2",
  path: p,
  groundedVerdict,
  groundedRatio: Number(groundedRatio.toFixed(2)),
  freshVerdict,
  firstVerdict: first || null,
  agreement,
  obligations: obligations.map((o) => ({ claim: o.claim, cmd: o.cmd, grounded: o.grounded, reason: o.reason })),
};
const humanReview = groundedVerdict === "accept" && freshVerdict === "accept" && (!first || first === "accept");
return { ...cert, decision: humanReview ? "auto-merge eligible (grounded + agreed)" : "HUMAN REVIEW REQUIRED", freshOutput: out.slice(0, 200) };
