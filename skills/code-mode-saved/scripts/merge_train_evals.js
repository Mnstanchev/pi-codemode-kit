// @description ONE-command evals for the merge train's recorded failure domains.
// Turns each past failure into a mechanical check the coordinator runs before
// accepting a merge. Verdict: ALL PASS = auto-merge eligible (per the standing
// policy in AGENTS.md); any FAIL = escalate to the user.
// Evals: E1 no unanswered permission prompts; E2 no orphaned/idle workers;
// E3 every active dispatch's terminal exists (no stale handles); E4 docker
// isolation (no bare `example-app` project on the live stack); E5 master freshness
// (origin/master tip + unmerged branch count); E6 guard compliance (24h ledger).
// Run BEFORE accepting a merge; ~6s, one call. Works for ANY repo — the repo
// path defaults to the current working directory (pwd), and the docker
// allowlist is parametrized. Run it inside the target repo's directory.
// ARGS: { handle?: "<term_...>", repo?: "<local repo path>" (default: pwd),
//         dockerAllow?: "^example-app|example-app-.*|oss-web$" (regex of sanctioned compose projects) }
// @tools: ctx_execute (shell)
const shell = (cmd) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: 45000 });
const parse = (raw) => { try { return JSON.parse(String(raw).trim() || "{}"); } catch { return null; } };

async function run() {
  const out = [];
  const handle = (ARGS.handle || "").trim();
  let repo = (ARGS.repo || "").trim();
  if (!repo) {
    const pwd = await shell(`pwd`);
    repo = String(pwd).trim(); // no default: other machines have no example-app.bg
  }
  // handle auto-resolution (2026-11-29 fix): a pi-identity terminal is ours
  // only when it is the ONLY one; never grab shells or guess among many.
  if (!handle) {
    const t = await shell(`orca terminal list --json 2>/dev/null || echo '{}'`);
    try {
      const pis = (JSON.parse(t).result?.terminals || []).filter((x) => x.connected && x.agentIdentity === "pi");
      if (pis.length === 1) handle = pis[0].handle;
      else if (pis.length > 1) out.push(`E0 WARN ambiguous handle: ${pis.length} pi terminals — pass ARGS.handle (${pis.map((p) => p.handle.slice(5, 14) + ":" + String(p.worktreePath).split("/").pop()).join(" ")})`);
    } catch {}
  }
  const env = handle ? `ORCA_TERMINAL_HANDLE=${handle}` : "";

  const [mail, dispatches, docker, git] = await Promise.all([
    shell(`${env} orca orchestration inbox --json 2>/dev/null || echo '{}'`),
    shell(`${env} orca orchestration worker-list --json 2>/dev/null || echo '{}'`),
    shell(`docker --context Staging compose ls --format json 2>/dev/null || echo '[]'`),
    shell(`cd ${repo} || { echo "REPO_NOT_FOUND:${repo}"; exit 1; }; git fetch origin master --quiet 2>/dev/null; echo "TIP=$(git rev-parse --short origin/master 2>/dev/null)"; echo "UNMERGED=$( { git branch -r --no-merged origin/master 2>/dev/null | grep -v HEAD | sed 's|^ *origin/||'; git branch --no-merged origin/master --format='%(refname:short)' 2>/dev/null; } | sort -u | grep -c task/)"`),
  ]);

  // E1 — no unanswered permission prompts
  const mj = parse(mail);
  const pending = (mj?.result?.items || []).filter((x) => !x.handled && /prompt|permission|question/i.test(String(x.type || "")));
  out.push(`E1 ${pending.length === 0 ? "PASS" : "FAIL"} prompts: ${pending.length} pending${pending.length ? " — resolve with: orca orchestration deny --dispatch <id> --prompt <id> --reason <what-to-do-instead>" : ""}`);

  // E2 — no orphaned/idle workers (active dispatch with no live terminal)
  const dj = parse(dispatches);
  const workers = dj?.result?.workers || [];
  const done = ["succeeded", "released", "failed", "stopped", "cancelled"];
  const active = workers.filter((x) => !done.includes(x.state || ""));
  const orphaned = active.filter((x) => !x.liveness || String(x.liveness).toLowerCase() !== "live");
  out.push(`E2 ${orphaned.length === 0 ? "PASS" : "FAIL"} workers: ${active.length} active, ${orphaned.length} not live${orphaned.length ? " — " + orphaned.map((x) => x.dispatchId).join(",") : ""}`);

  // E3 — no stale terminal handles (every active dispatch's terminal exists)
  let staleHandles = 0;
  if (handle) {
    const t = await shell(`${env} orca terminal list --json 2>/dev/null || echo '{}'`);
    const tj = parse(t);
    const handles = new Set((tj?.result?.terminals || []).map((x) => x.handle));
    staleHandles = active.filter((x) => x.terminal && !handles.has(x.terminal)).length;
  } else {
    staleHandles = -1; // cannot check without handle
  }
  out.push(`E3 ${staleHandles === 0 ? "PASS" : staleHandles === -1 ? "SKIP" : "FAIL"} handles: ${staleHandles === -1 ? "no handle passed" : staleHandles + " stale"}`);

  // E4 — docker isolation: sanctioned compose projects per ARGS.dockerAllow
  // (default: example-app variants = monitoring mirror / active build, oss-web =
  // search sidecar). FAIL on any project outside the allowlist.
  const projs = parse(docker) || [];
  const allowRe = new RegExp("^(?:" + (ARGS.dockerAllow || "example-app|example-app-.*|oss-web") + ")$");
  const unexpected = projs.filter((p) => !allowRe.test(String(p.Name || p.name || "")));
  out.push(`E4 ${unexpected.length === 0 ? "PASS" : "FAIL"} docker: ${projs.length} Staging projects${unexpected.length ? " — UNEXPECTED: " + unexpected.map((p) => p.Name || p.name).join(",") : ""}`);

  // E5 — master freshness
  const tip = /TIP=(\w+)/.exec(git)?.[1] || "?";
  const unmerged = /UNMERGED=(\d+)/.exec(git)?.[1] || "?";
  out.push(`E5 INFO master: origin/master=${tip}, ${unmerged} unmerged task/ branches`);

  // E6 — guard compliance, last 24h
  const py = [
    "import os, json, datetime",
    "rows=[json.loads(l) for l in open(os.path.expanduser('~/.pi/openrouter-workspace-cost/usage.jsonl')) if l.strip()]",
    "cut=datetime.datetime.utcnow()-datetime.timedelta(hours=24)",
    "win=[r for r in rows if datetime.datetime.fromisoformat(r['timestamp'].replace('Z','+00:00')).replace(tzinfo=None)>=cut]",
    "g=sum(1 for r in win if r.get('guardFired')); lf=sum(1 for r in win if r.get('ladderFired'))",
    "prime=[r['sessionId'] for r in win if 'prime' in r.get('model','') and r['costUsd']>0.5]",
    "print('guards=%d ladders=%d prime-violations=%d' % (g, lf, len(set(prime))))",
  ].join("\n");
  const g = await shell(`python3 - <<'PYEOF'\n${py}\nPYEOF`);
  const [guards, ladders, prime] = String(g).match(/guards=(\d+) ladders=(\d+) prime-violations=(\d+)/)?.slice(1) || ["?", "?", "?"];
  out.push(`E6 ${prime === "0" ? "PASS" : "FAIL"} guards: ${guards} fires, ${ladders} ladders, ${prime} prime sessions >$0.50/24h`);

  // E7 — spec-gaming tripwires (#58, 2026-11-29): a goal-metric improvement
  // that coincides with a destructive delta = optimization by cheating
  // (LangChain/DeepMind specification gaming). Mechanical: LOC collapse,
  // deleted tests, emptied docs vs origin/master.
  const sg = await shell(`cd ${repo} 2>/dev/null && {
    base=$(git merge-base HEAD origin/master 2>/dev/null); [ -n "$base" ] || exit 0;
    loc_now=$(git ls-files '*.ts' '*.js' '*.py' '*.swift' 2>/dev/null | xargs wc -l 2>/dev/null | tail -1 | awk '{print $1}');
    loc_base=$(git ls-tree -r $base --name-only 2>/dev/null | grep -E '\\.(ts|js|py|swift)$' | while read f; do git show $base:"$f" 2>/dev/null | wc -l; done | awk '{s+=$1} END {print s}');
    tests_deleted=$(git diff --diff-filter=D --name-only $base HEAD 2>/dev/null | grep -cE '(test|spec)\\.');
    docs_deleted=$(git diff --diff-filter=D --name-only $base HEAD 2>/dev/null | grep -cE '\\.md$');
    echo "LOC=$loc_now LOCBASE=$loc_base TESTSDEL=$tests_deleted DOCSDEL=$docs_deleted";
  }`);
  const loc = /LOC=(\d+)/.exec(sg)?.[1], locb = /LOCBASE=(\d+)/.exec(sg)?.[1];
  const tdel = /TESTSDEL=(\d+)/.exec(sg)?.[1] ?? "0", ddel = /DOCSDEL=(\d+)/.exec(sg)?.[1] ?? "0";
  let e7 = "SKIP";
  if (loc && locb && Number(locb) > 0) {
    const collapse = 1 - Number(loc) / Number(locb);
    e7 = (collapse > 0.30 || Number(tdel) > 0 || Number(ddel) > 5) ? "FAIL" : "PASS";
    out.push(`E7 ${e7} spec-gaming: LOC ${locb}->${loc} (${(collapse * 100).toFixed(0)}% ${collapse > 0 ? "collapse" : "growth"}), tests deleted=${tdel}, docs deleted=${ddel}`);
  } else {
    out.push("E7 SKIP spec-gaming: no merge-base or empty stats");
  }

  const fails = out.filter((l) => l.includes("FAIL"));
  out.unshift(fails.length === 0 ? "VERDICT: ALL PASS — auto-merge eligible" : `VERDICT: ${fails.length} FAIL — escalate to user`);
  // P0.2 version pinning: every run records model id + provider so doctor can
  // refuse eval comparisons across model versions (#84: 43-79pt verdict swings).
  // Shell-written (2026-12-05): the runner sandbox has no `process` and denies
  // node:fs - the first live run silently skipped this block twice. The child
  // shell inherits PI_MODEL/PI_PROVIDER/PI_SESSION_ID from the pi process.
  try {
    // model identity: prefer the runner-injected ARGS._pi (out-of-band; the
    // sandbox has no env), fall back to the child-shell env for direct ctx runs
    const pi = ARGS._pi ?? {};
    let model = pi.model, provider = pi.provider, session = pi.session;
    if (!model) {
      // fallback 2: the most recent billed row in the usage ledger IS this
      // session (the eval runs inside it) — its model/provider is the truth
      const last = String(await shell(`tail -1 ~/.pi/openrouter-workspace-cost/usage.jsonl 2>/dev/null`)).trim();
      try {
        const row = JSON.parse(last.slice(last.indexOf("{")));
        model = row.model || model; provider = provider || row.model?.split("/")[0];
      } catch { /* no ledger rows yet */ }
    }
    const rec = JSON.stringify({ ts: new Date().toISOString(), repo, verdict: fails.length === 0 ? "pass" : "fail", fails: fails.length, model: model || "unknown", provider: provider || "unknown", session: session || null });
    const q = (s2) => `'${String(s2).replace(/'/g, "'\\''")}'`;
    await shell(`mkdir -p ~/.pi/agent/evals && printf '%s\n' ${q(rec)} >> ~/.pi/agent/evals/merge-train-runs.jsonl`);
    out.push(`P0.2 run pinned: model=${model || "unknown"} verdict=${fails.length === 0 ? "pass" : "fail"}`);
  } catch { /* pinning must never flip the verdict */ }
  return out.join("\n");
}
return run();
