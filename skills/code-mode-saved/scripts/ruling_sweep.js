// @description Ruling sweep — closes the "failure → permanent rule" gap
// (harness Part 4 made mechanical). Collects every recorded deviation/flake
// from VERIFICATION.md sources: the version on origin/master (post-merge) and
// any extra paths passed (e.g. an active worktree's file). Prints each as a
// candidate rule and APPENDS unique entries to ~/.pi/agent/ruling-queue.md so
// the session-close ritual cannot forget them. v2.1 (constitution layer):
// candidates are ALSO appended as `status: proposed` amendments to
// ~/.pi/agent/CONSTITUTION.md — the queue is a pointer, the constitution is
// the source of truth. Run at merge time, before commit; the close ritual
// reads the queue and promotes each line into a constitution rule (human
// approves), a guard, a saved script, or an explicit discard.
// ARGS: { repo?: "<local repo path>" (default pwd), paths?: ["<VERIFICATION.md>", ...] }
// @tools: ctx_execute (shell)
const shell = (cmd) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: 30000 });

async function run() {
  let repo = (ARGS.repo || "").trim();
  if (!repo) repo = (await shell(`pwd`)).trim();
  const extras = (ARGS.paths || []).filter(Boolean);
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

  const code = [
    `cd ${q(repo)} || { echo "REPO_NOT_FOUND:${repo}"; exit 1; }`,
    // master's copy (survives worktree removal — mt-task82 precedent)
    `echo "===== SOURCE master:VERIFICATION.md"`,
    `git show origin/master:VERIFICATION.md 2>/dev/null | sed -n '/^[# ]*## *Notes/,/^## [^N]/p' || echo "(none on master)"`,
    ...extras.map((p) => `echo "===== SOURCE ${p}"; sed -n '/^[# ]*## *Notes/,/^## [^N]/p' ${q(p)} 2>/dev/null || echo "(missing)"`),
    `true`,
  ].join("\n");
  const raw = await shell(code);
  if (/REPO_NOT_FOUND/.test(raw)) return `ruling_sweep: REPO_NOT_FOUND (${repo})`;

  // candidate rules = numbered/bulleted lines inside the Notes sections
  const lines = String(raw).split("\n");
  const cands = [];
  let cur = "";
  for (const l of lines) {
    if (/^===== SOURCE/.test(l)) { cur = l; continue; }
    const m = /^\s*(?:\d+\.|[-*])\s+(.{20,})$/.exec(l);
    if (m) cands.push(`${cur.replace("===== SOURCE ", "")} :: ${m[1].trim()}`);
  }
  if (!cands.length) return "ruling_sweep: no recorded deviations found — nothing to promote.";

  // persistent queue: append unique lines (the close ritual consumes this)
  const uniq = [...new Set(cands)];
  const queue = `${(await shell(`echo $HOME`)).trim()}/.pi/agent/ruling-queue.md`;
  const existing = String(await shell(`cat ${q(queue)} 2>/dev/null || true`)).split("\n");
  const fresh = uniq.filter((c) => !existing.some((e) => e.includes(c.slice(0, 60))));
  if (fresh.length) {
    const stamp = new Date().toISOString().slice(0, 10);
    const block = `\n## ${stamp} (${repo.split("/").pop()})\n` + fresh.map((c) => `- ${c}`).join("\n") + "\n";
    await shell(`cat >> ${q(queue)} <<'QEOF'${block}QEOF`);
    // v2.1: amend the CONSTITUTION as proposed rules (origin stamped, human approves).
    const constMd = `${(await shell(`echo $HOME`)).trim()}/.pi/agent/CONSTITUTION.md`;
    const amendments = fresh.map((c) => `- origin: ${stamp} ${repo.split("/").pop()} · scope: pending ruling · test-fixture: none · ttl: none · status: proposed\n- proposal: ${c.replace(/\|/g, "\u2502").slice(0, 400)}`).join("\n");
    await shell(`cat >> ${q(constMd)} <<'CEOF'\n\n## Proposed (awaiting ruling) — ${stamp}\n${amendments}\nCEOF`);
  }
  return [
    `ruling_sweep: ${cands.length} deviations found, ${fresh.length} NEW → queued in ruling-queue.md + proposed in CONSTITUTION.md`,
    ...uniq.slice(0, 10).map((c) => "  • " + c.slice(0, 140)),
    fresh.length < uniq.length ? `  (${uniq.length - fresh.length} already queued)` : "",
    "PROMOTE each before commit: guard line | saved script | spec rule — or discard explicitly.",
  ].filter(Boolean).join("\n");
}
return run();
