// @description ONE-call Orca state audit for coordinators. Replaces the sequential
// discovery loop (inbox, run-list, dispatch-show, task-list, terminal list) that
// wasted dozens of requests on merge day. Returns <=20 lines: worker dispatch
// states, terminals, unread mail, handle status. Run this FIRST on every wake,
// before any other orca call. Uses ctx_execute(shell) internally — NOT bash
// (codemode bash takes an object; ctx_execute takes {language, code}).
// Quirks discovered 2026-11-29 (verified against orca.dev/docs/cli/orchestration):
//  - orca orchestration has NO "status"/"worker-report"/"dispatch-list" commands.
//    Use: worker-list (dispatch states), inbox (mail), worker-read (output).
//  - WAKE RITUAL (official): after dispatching, the coordinator blocks on
//    `orca orchestration check --wait --types worker_done,escalation,question
//    --timeout-ms 900000 --json` — run it DIRECTLY in your shell, never inside
//    a script (a script's check consumes mail invisibly). --wait blocks until
//    mail arrives; that IS the wake mechanism for plain-terminal coordinators.
//  - terminal read needs --terminal, not --handle.
//  - ORCA_TERMINAL_HANDLE does NOT reach ctx_execute's shell — pass it via
//    ARGS.handle (echo it in your shell first) or the script reports MISSING.
//  - worker-read works AFTER worker-release (output is archived, not destroyed).
//  - worker_done send requires --outcome succeeded|failed.
//  - task-update --id <taskId> --note "..." = progress without a wake (≤500 chars).
// ARGS: { repo?: "<worktree selector>", handle?: "<term_...>" }
// @tools: ctx_execute (shell)
const repo = ARGS.repo || "";
const shell = (cmd) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: 30000 });

async function run() {
  const sections = [];

  let handle = (ARGS.handle || "").trim();
  if (!handle) {
    // fall back: probe env; if missing, find a live terminal handle ourselves
    const probe = await shell(`echo "\${ORCA_TERMINAL_HANDLE:-}"`);
    handle = (probe || "").trim();
  }
  if (!handle) {
    const t = await shell(`orca terminal list --json 2>/dev/null || echo '{}'`);
    try {
      // self-ID fix (2026-11-29): a pi terminal is ours only when it is the
      // ONLY pi-identity terminal. Never grab a plain shell (the old
      // `.find(connected)` grabbed Dikrasin.bg's shell) or guess among many.
      const pis = (JSON.parse(t).result?.terminals || []).filter((x) => x.connected && x.agentIdentity === "pi");
      if (pis.length === 1) handle = pis[0].handle;
      else if (pis.length > 1) sections.push(`AMBIGUOUS_HANDLE: ${pis.length} pi terminals — pass ARGS.handle: ${pis.map((p) => p.handle.slice(5, 14) + "(" + String(p.worktreePath).split("/").pop() + ")").join(" ")}`);
    } catch {}
  }
  // --from is NOT valid for worker-list/inbox — they read ORCA_TERMINAL_HANDLE env
  const env = handle ? `ORCA_TERMINAL_HANDLE=${handle}` : "";

  const parse = (raw) => { try { return JSON.parse(String(raw).trim() || "{}"); } catch { return null; } };

  const [dispatches, terminals, mail] = await Promise.all([
    shell(`${env} orca orchestration worker-list --json 2>/dev/null || echo '{}'`),
    shell(`orca terminal list ${repo ? "--worktree " + repo : ""} --json 2>/dev/null || echo '{}'`),
    shell(`${env} orca orchestration inbox --json 2>/dev/null || echo '{}'`),
  ]);

  // 1. Worker dispatches with state
  const dj = parse(dispatches);
  if (dj) {
    const items = dj.result?.workers || [];
    const active = items.filter((x) => !["succeeded", "released", "failed", "stopped", "cancelled"].includes(x.state || ""));
    sections.push(`WORKERS: ${active.length} active / ${items.length} total`);
    for (const x of items.slice(0, 8)) {
      sections.push(`  ${x.dispatchId} state=${x.state} liveness=${x.liveness || "?"} term=${x.terminalState || "?"} ws=${String(x.workspace || "").split("/").pop()}`);
    }
  } else {
    sections.push("workers: no JSON (needs --from handle or check --help)");
  }

  // 2. Terminals for the repo
  const tj = parse(terminals);
  if (tj) {
    const terms = (tj.result?.terminals || []).slice(0, 8);
    sections.push(`TERMINALS: ${terms.length}`);
    for (const x of terms) {
      sections.push(`  ${String(x.handle).slice(0, 14)}… ${String(x.worktreePath || "").split("/").pop()} branch=${String(x.branch || "").replace("refs/heads/", "")} last=${x.lastOutputAt ? "recent" : "idle"}`);
    }
  } else {
    sections.push("terminals: no JSON");
  }

  // 3. Unread mail — the wake signal
  const mj = parse(mail);
  if (mj) {
    const items = mj.result?.messages || [];
    const pending = items.filter((x) => !x.handled);
    // PROMPT ESCALATIONS FIRST: a worker waiting on a permission prompt
    // deadlocks the pipeline. Resolve with: orca orchestration deny --dispatch
    // <dispatchId> --prompt <approval_id> --reason "..."
    const prompts = pending.filter((x) => /prompt|approval/i.test(`${x.type} ${x.subject || ""}`));
    const other = pending.filter((x) => !prompts.includes(x));
    sections.push(`UNHANDLED MAIL: ${pending.length}/${items.length} (prompts: ${prompts.length})`);
    for (const x of prompts.slice(0, 5)) {
      const p = x.payload || {};
      sections.push(`  PROMPT ${x.id} dispatch=${p.dispatchId || "?"} subj=${String(x.subject || "").slice(0, 50)} → deny --dispatch ${p.dispatchId || "?"} --prompt <approval_id>`);
    }
    for (const x of other.slice(0, 5)) sections.push(`  ${x.id} type=${x.type} to=${String(x.to || "").slice(0, 24)} subj=${String(x.subject || "").slice(0, 60)}`);
  } else {
    sections.push("mail: no JSON");
  }

  sections.push(`handle=${handle ? handle.slice(0, 14) + "…" : "MISSING (steer/wake fail — run inside Orca or pass ARGS.handle)"}`);
  sections.push(`wake: after dispatch, block on: orca orchestration check --wait --types worker_done,escalation,question --timeout-ms 900000 --json`);
  return sections.join("\n");
}

return run();
