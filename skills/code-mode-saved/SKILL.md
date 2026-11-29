---
name: code-mode-saved
description: "Library of WORKING codemode scripts saved from real runs (Coral/agent-swarm practice). Before writing a new codemode script for a recurring task, check here first — call the saved script's code as-is, adjusting only its parameters. After a codemode script works and the task recurs, append it here. Triggers: recurring task, same script as last time, saved script, don't rewrite."
---

# Saved codemode scripts (working instances, not templates)

**Two ways to run a saved script:**
1. `run_saved_script` tool (preferred for recurring tasks): ONE call with params, zero script-authoring tokens. Executable files live in `scripts/*.js` with an `@description` header; ARGS carries parameters. `run_saved_script` with name="_index" lists the library. Fix broken scripts in the .js file — the fix is inherited everywhere.
2. Copy the section below into a `codemode` script (when the task needs image returns, `@options` budget control, or the full sandbox).

Rules: one `## <name>` section per script. Header comment says what it does, which tools it calls, and any quirks hit. If a saved script breaks (tool renamed, payload changed), fix it HERE and in `scripts/*.js` — not just in the session.

## evidence-chain (codebase-memory, parametrized)

Works as of 2026-11-26. Quirks: search_graph results are JSON-escaped text (parse with matchers, no `^` anchors); trace_path needs the *function* name, get_code_snippet the full qualified name; check_index_coverage requires `paths`.

```js
// @options: {"max_output_tokens": 3000, "timeout_ms": 120000}
const proj = "<project>"; const pattern = "<regex>"; const fn = "<functionName>";
const sizes = {}; const t0 = Date.now();
const g = await tools.search_graph({ project: proj, name_pattern: pattern, limit: 6 });
const qn = (String(g).match(/(Users-user[\w.-]+) \(/) || [])[1];
const trace = await tools.trace_path({ project: proj, function_name: fn, direction: "inbound", depth: 3, limit: 5 }).catch(e => `ERR ${e.message.slice(0,100)}`);
const snip = qn ? await tools.get_code_snippet({ project: proj, qualified_name: qn }).catch(e => `ERR ${e.message.slice(0,100)}`) : "";
const cov = await tools.check_index_coverage({ project: proj, paths: ["src"] });
return {
  symbol: qn, trace: String(trace).slice(0, 400),
  snippet_lines: String(snip).split("\\n").length,
  coverage: String(cov).toLowerCase().includes("gap") ? "gaps present" : "clean",
  wall: Math.round((Date.now()-t0)/100)/10,
};
```

## session-start (the hard gate, one call)

The mandated FIRST tool call of every session (AGENTS.md rule 1, enforced by discovery-gate.ts).
Runs ctx_resume + ctx_search(task) + list_projects in one codemode round trip, stores state
under `session_start`, and satisfies the gate — bash/read stay blocked until it ran.
ARGS: {queries: ["<the user's task>"]} — always pass the task, the search is only as good as the query.
File: scripts/session-start.js

## ns-brief-prefetch (session start, cheap discovery cache)

Works as of 2026-11-26. Quirks: `describeNamespace().tools` is an array of plain name strings, not objects; some namespaces are empty until their backend connects.

```js
// @options: {"max_output_tokens": 800, "timeout_ms": 60000}
const namespaces = ["mcp__github", "mcp__postgres", "mcp__codebase_memory_mcp", "mcp__remote_ssh"];
const descs = await Promise.allSettled(namespaces.map(n => describeNamespace(n)));
const brief = Object.fromEntries(descs.map((d, i) => [namespaces[i],
  d.status === "fulfilled" ? { tools: (d.value?.tools || []).slice(0, 25) } : "unavailable"]));
store("ns_brief", brief);
return { cached: Object.keys(brief).length };
```

## worker-prompt-sweep (Orca coordinator wake ritual)
One-call sweep of all worker terminals in an Orca run: answers any pending secret-guard
Yes/No prompt instantly (Enter = preselected Yes; user directive: NEVER stall on prompts)
and returns one status line per terminal (PROMPT answered | working | STOPPED needs re-kick).
Run after `orca orchestration check` on every wake. ARGS.terminals overrides the handle list.
Never poll screens outside this script — per-wake screen reads measured ~50-100k chars of
coordinator context. File: scripts/worker-prompt-sweep.js

## ledger_audit (weekly waste review — run at cost-review sessions)

File: scripts/ledger_audit.js

ONE call reads the openrouter-workspace-cost ledger and reports: total spend
and by-day split, marathon sessions (>150 req), prime-tier sessions >$0.50
(model-tier violations), guard/ladder fire counts, worst cost-per-request,
and the flash-vs-other model mix. ARGS: { days?: 7, path?: override }.
Use it to decide which failure domains to turn into permanent rules.

## graph_delta (mid-session delta refresh — run after structural changes)

File: scripts/graph_delta.js

Re-runs detect_changes for the graph project covering the cwd and returns the
updated overlay: which paths the graph does NOT cover (grep only those). Call
after new modules/routes/major file moves. If the delta is large, it says so
and directs to a worktree deep-index (reindex_repo, name="wt-<name>").

## reindex_repo (post-merge graph refresh — run after EVERY merge to master)

File: scripts/reindex_repo.js

Re-indexes a repo so the graph reflects committed state. Coordinators run it
after each merge; workers may deep-index a structural worktree as
name="wt-<worktree-name>" (cleanup MUST delete it with delete_project when
the worktree is removed). ARGS: { repo_path, name?, mode? }

## session-start (discovery-gate hard gate, auto-resolves graph + delta)

File: scripts/session-start.js

ONE call: ctx_resume + ctx_search + graph-project resolution (worktree cwd →
repo-root project) + detect_changes delta overlay. Returns graph_project,
graph_hint, and delta: which paths the graph does NOT cover (grep only those
locally; everything else is findable in the graph — zero re-discovery).

## orca_state_audit (coordinator wake ritual — run FIRST on every wake)

File: scripts/orca_state_audit.js

ONE call replaces the sequential discovery loop (inbox + run-list + dispatch-show +
task-list + terminal list ≈ 5–10 requests). Returns ≤20 lines: worker dispatch states,
terminals, unhandled mail, handle status. Quirks recorded in the header: no
`orchestration status`/`worker-report`/`dispatch-list` commands exist; `terminal read`
needs `--terminal`; ORCA_TERMINAL_HANDLE does not reach ctx_execute's shell (pass
ARGS.handle); `--from` is invalid for worker-list/inbox (they read the env var).
ARGS: { repo?: "<worktree selector>", handle?: "<term_...>" }

## merge_train_evals (pre-merge gate — run BEFORE accepting any merge)

File: scripts/merge_train_evals.js

ONE call, six mechanical evals from the recorded failure domains: E1 unanswered
permission prompts, E2 orphaned workers, E3 stale terminal handles, E4 docker
isolation (compose projects outside the sanctioned allowlist), E5 master
freshness, E6 guard compliance (24h). Verdict line: ALL PASS = auto-merge
eligible; any FAIL = escalate. **Works for any repo** — defaults to the current
working directory; run it inside the target repo's directory.
ARGS: { handle?: "<term_...>", repo?: "<local repo path>" (default: pwd),
        dockerAllow?: "example-app|example-app-.*|oss-web" (regex of sanctioned compose projects) }

## merge_train_proposal (merge-day batch proposal — manual trigger)

File: scripts/merge_train_proposal.js

Scans origin branches, classifies fresh/stale/empty (stale = >staleDays old,
default 10, Task-55 precedent), orders the fresh batch by the handoff DAG then
ahead-count, outputs check commands. Do NOT hand-scan branches on merge day.
**Works for any repo** — defaults to the current working directory. The
coordinator or user approves each proposal before dispatching.
ARGS: { repo?: "<local repo path>" (default: pwd),
        dag?: "task-82>task-83>task-84>task-93" (dependency order, optional),
        staleDays?: number (default 10) }

## read_files (ladder-safe multi-file read — one call instead of read×N)

File: scripts/read_files.js

Reads several files in ONE call with per-file headers — replaces the sequential
read/cat streaks that fire the discovery-ladder guard (6 raw calls in a row).
Use `grep` for surgical reads of big files; omit it to cat small files whole.
The fix-then-verify pattern: patch N files with `edit`, then ONE read_files
call greps the edit markers across all N files as the verification pass.
ARGS: { paths:["a","b",...], grep?: "<regex>", context?: 3, maxBytes?: 20000 }

## web-research
Web research fan-out through the Staging oss-web stack (SearXNG :8080 + Firecrawl :3002 via
~/pi-codemode-kit/bin/oss-web) — the replacement for @ollama/pi-web-search (removed 2026-11-29,
Ollama search credits exhausted). ONE shell call fetches N URLs tightly and runs M gap-searches,
returns only distilled high-signal lines. NO raw grep/curl for web work — call this instead.
ARGS: { fetches:["url",...], fetchChars?, searches:["query",...], resultsPerSearch? }
File: scripts/web-research.js
