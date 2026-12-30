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

## tier_route (R-005 v2 dispatch helper — run BEFORE spawning workers)

File: scripts/tier_route.js. Classifies tasks: script-only / rote (local→flash ladder) / judgment (prime direct). Quirks: pure heuristic JS (codemode sandbox has no fs); judgment+bulk in one task returns `prime-script` (script the data path, prime the decision).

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

## wait-for-job (the sanctioned no-sleep-poll pattern, ONE call)

File: scripts/wait-for-job.js

Starts a job detached, waits for its exit INSIDE the ctx_execute subprocess
(poll loop runs in shell, never in a model turn), prints exit code + last 25
log lines. The sleep-poll guard cannot fire on this shape. Timeout defaults
1800s; on timeout the job is killed and reported. ARGS: {cmd, log?, timeoutS?}

## research-fact (grounded web claim — anti-hallucination for research)

File: scripts/research-fact.js

Search oss-web (SearXNG on Staging) → fetch top result via Firecrawl → store in
ctx_index → return quote + URL + stored-source. Rule: web citations come from
the stored ctx_index source (re-findable via ctx_search), never from model
memory. ARGS: {query, fetchIndex?=1, maxChars?=6000}

## verify-twice (verifier-on-verifier — grade VERIFICATION.md with fresh eyes)

File: scripts/verify-twice.js

Spawns a FRESH headless flash session (no anchor bias) to grade a
VERIFICATION.md against the 5-row rubric; compares with the coordinator's
verdict via ARGS.firstVerdict. DISAGREE = mandatory human review. Budget:
script may extend the runner via `// @options: {"timeout_ms": N}` (cap 600s —
runner support added 2026-11-29). Verified live: AGREE on the merge-train
Task-84 file. ARGS: {path, firstVerdict?}

## session-audit (per-day cost/warning/rejection audit of ALL pi sessions)

File: scripts/session-audit.js (scanner: bin/session-audit.js)

ONE call replaces the hand-written JSONL scanners from 2026-11-29. Lists every
pi session for a day (terminal + Orca worktrees) with cost, purpose, top
tools, REAL guard fires (steering injections, not quoted/source text), and
rejections classified into secret-denials / aborts / merge-conflict dumps —
never lump them together (the old scanner counted conflict markers as
"rejections"). Run at any cost-review or post-mortem. ARGS: {day?: "YYYY-MM-DD"}

## read_files (ladder-safe multi-file read — one call instead of read×N)

File: scripts/read_files.js

Reads several files in ONE call with per-file headers — replaces the sequential
read/cat streaks that fire the discovery-ladder guard (6 raw calls in a row).
Use `grep` for surgical reads of big files; omit it to cat small files whole.
The fix-then-verify pattern: patch N files with `edit`, then ONE read_files
call greps the edit markers across all N files as the verification pass.
ARGS: { paths:["a","b",...], grep?: "<regex>", context?: 3, maxBytes?: 20000 }
## where (one-call "where is X" — graph first)
File: scripts/where.js
Wraps search_graph and returns only the top path:line rows. Call this BEFORE grep/read for any where/what/which-defines question. ARGS: { project, query? | name_pattern?, file_pattern?, limit? }
## file_api (one-call list of a file's symbols)
File: scripts/file_api.js
Lists the symbols defined in one file from the graph (no full read). ARGS: { project, path, limit? }
## trace_calls (one-call callers/callees)
File: scripts/trace_calls.js
Wraps trace_path for inbound/outbound/both directions. ARGS: { project, function_name, direction?, depth?, limit? }
## repo_map (one-call architecture map)
File: scripts/repo_map.js
Returns the compact architecture map (entry points, modules) from the graph. Use after a reindex or when a session needs the repo layout in one call. ARGS: { project, path? }
