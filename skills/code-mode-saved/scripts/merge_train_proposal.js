// @description Merge-day proposal script: scans origin branches, classifies
// fresh vs stale vs empty, and proposes the next batch (dependency-ordered via
// the handoff DAG when present). MANUAL trigger on merge day — not a standing
// automation. Output <=20 lines: PROPOSED / STALE / SKIP + the check command
// per proposal. The coordinator (or user) approves before dispatching.
// ARGS: { repo?: "<local repo path>" (default: pwd — run inside the target repo),
//         dag?: "task-82>task-83>task-84>task-93" (dependency order, optional),
//         staleDays?: number (default 10) }
// @tools: ctx_execute (shell)
const shell = (cmd) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: 45000 });

async function run() {
  let repo = (ARGS.repo || "").trim();
  if (!repo) {
    const pwd = await shell(`pwd`);
    repo = String(pwd).trim();
  }
  // A repo may be given as an Orca repo-id (UUID) rather than a path — resolve
  // it via the project-root terminal's worktree (schema verified 2026-11-29).
  // Previously a UUID silently no-opped every git call ("train is clear" lie).
  {
    const ok = await shell(`[ -d "${repo}" ] && echo DIR_OK || echo DIR_NO`);
    if (!/DIR_OK/.test(ok)) {
      const tl = await shell(`orca terminal list --json 2>/dev/null || echo '{}'`);
      try {
        const hit = (JSON.parse(tl).result?.terminals || []).find(
          (x) => String(x.worktreeId || "").startsWith(repo) && String(x.worktreePath || "").includes("/projects/")
        );
        if (hit) repo = hit.worktreePath;
      } catch {}
    }
  }
  const dag = (ARGS.dag || "").split(">").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const staleDays = ARGS.staleDays || 10;
  const cut = new Date(Date.now() - staleDays * 86400000).toISOString().slice(0, 10);

  const raw = await shell([
    `cd ${repo} || { echo "REPO_NOT_FOUND:${repo}"; exit 1; }`,
    `git fetch origin --prune --quiet 2>/dev/null`,
    `echo "MASTER=$(git rev-parse --short origin/master)"`,
    // local + remote union: workers create local task/ branches that are
    // never pushed — a remote-only scan reported "train is clear" while 3
    // local branches were unmerged (2026-11-29 bug).
    `for b in $( { git branch -r --no-merged origin/master | grep -v 'HEAD' | sed 's|^ *origin/||' | tr -d ' '; git branch --no-merged origin/master --format='%(refname:short)'; } | sort -u ); do`,
    `  n=$(git rev-list --count origin/master.."$b" 2>/dev/null || echo -1)`,
    `  d=$(git log -1 --format=%ci "$b" 2>/dev/null | cut -d' ' -f1)`,
    `  echo "$b|$n|$d"`,
    `done`,
  ].join("\n"));

  if (/REPO_NOT_FOUND/.test(raw)) return `merge_train_proposal: REPO_NOT_FOUND (${repo}) — pass ARGS.repo as a local path or the Orca repo-id`;
  const lines = String(raw).split("\n");
  const master = /MASTER=(\w+)/.exec(raw)?.[1] || "?";
  const branches = [];
  for (const l of lines) {
    const m = /^([A-Za-z0-9._\/-]+)\|(-?\d+)\|(.+)$/.exec(l);
    if (m) branches.push({ name: m[1], ahead: parseInt(m[2]), date: m[3] });
  }

  const empty = branches.filter((b) => b.ahead === 0);
  const stale = branches.filter((b) => b.ahead > 0 && b.date < cut); // >staleDays old = likely superseded (Task-55 precedent)
  const fresh = branches.filter((b) => b.ahead > 0 && !stale.includes(b));

  // dependency order: dag positions first, then by ahead ascending (quick wins first)
  const pos = (n) => { const i = dag.findIndex((d) => n.toLowerCase().includes(d)); return i === -1 ? 99 : i; };
  fresh.sort((a, b) => pos(a.name) - pos(b.name) || a.ahead - b.ahead);

  const out = [];
  out.push(`origin/master=${master}; ${fresh.length} fresh / ${stale.length} stale / ${empty.length} empty unmerged branches`);
  out.push(`PROPOSED BATCH (approve each before dispatch — one worker per PR, flash):`);
  for (const b of fresh.slice(0, 5)) {
    out.push(`  + ${b.name} (+${b.ahead} commits, last ${b.date}) — check first: git log --oneline origin/master..${b.name} | head -5`);
  }
  if (fresh.length > 5) out.push(`  (+${fresh.length - 5} more queued after this batch)`);
  if (stale.length) {
    out.push(`STALE (close without a worker — verify staleness first, Task-55 precedent):`);
    for (const b of stale.slice(0, 3)) out.push(`  - ${b.name} (+${b.ahead}, last ${b.date}) — likely superseded by master`);
  }
  if (empty.length) out.push(`EMPTY (delete): ${empty.map((b) => b.name).join(", ")}`);
  if (!fresh.length && !stale.length) out.push("Nothing to merge — train is clear.");
  return out.join("\n");
}
return run();
