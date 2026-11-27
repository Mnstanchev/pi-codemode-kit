---
name: code-mode-recipes
description: "Tested codemode/ctx_batch script skeletons for bulk work. Use whenever a task hits the AGENTS.md Code Mode rubric (fan-out, loops, >10 items, large results) — copy and adapt a recipe instead of writing a script from scratch. Triggers: codemode script, bulk, fan-out, loop over issues/pages/rows/hosts, evidence chain, triage."
---

# Code Mode recipes (pi codemode)

Copy a skeleton, change the tool names and filters, return only the summary.
Rules baked into every recipe:

- First line sets the output budget: `// @options: {"max_output_tokens": 2000, "timeout_ms": 120000}`.
- Independent calls go in `Promise.allSettled()`; collect failures, don't fail the script.
- `return` only counts/verdicts/lines the model needs to read. Intermediate data stays in variables or `store()`.
- Scripts have **no network** — URL/research fan-outs go through `ctx_execute` (curl), not codemode.
- Images reach the model only via `image()`; scripts get full untruncated tool results.
- **`tools.bash` shape varies** (context/tee interception): use the canonical helper from the library, not inline workarounds:
  ```js
  const bashText = (r) => typeof r === "string" ? r : (r.output ?? JSON.stringify(r));
  const s = bashText(await tools.bash({ command: "..." }));
  ```
  Never count lines from intercepted output (it is head/tail-truncated); aggregate IN the command (`| wc -l`) instead.
- **Session-start scripts vs the discovery gate**: `bash`/`read` from inside codemode are gated until `ctx_resume`+`ctx_search` ran. The block is a catchable Error — wrap gated calls in `try/catch`, or run the ctx ritual before the script. The gate's error text says exactly this.
- **Sandbox ≠ key safety**: scripts have no fs/network of their own, but they wield the session's tools — credential files were one `tools.read()` away until the `secret-guard` extension (blocks user-level credential stores, asks for repo .env/.pem/.key). Don't claim key invisibility in writing; the guard is the guarantee.
- Edge-verified 2026-11-27: options line off the first line → rejected before run; `store()` >262,144 chars → RangeError; `exit()` skips trailing code; uncaught child failure → partial output kept + error text carried.

## R1 — codebase-memory evidence chain (one script replaces 4-5 round-trips)

```js
const proj = "<project>";                    // from list_projects or ctx memory
const g = await tools.search_graph({ project: proj, name_pattern: "<regex>", limit: 6 });
const qn = (String(g).match(/(Users-user[\w.-]+) \(/) || [])[1]; // group header = qualified name
const results = await Promise.allSettled([
  tools.trace_path({ project: proj, function_name: (qn||"").split(".").pop(), direction: "inbound", depth: 3, limit: 5, include_evidence: true }),
  tools.get_code_snippet({ project: proj, qualified_name: qn, include_neighbors: true }),
  tools.check_index_coverage({ project: proj, paths: ["src"] }),
]);
const [trace, snip, cov] = results.map(r => String(r.status === "fulfilled" ? r.value : `ERR ${r.reason?.message?.slice(0,120)}`));
return {
  symbol: qn, trace_chars: trace.length, snippet_lines: (snip.match(/\n/g)||[]).length + 1,
  key_evidence: trace.split("\\n").slice(0,4),           // only the edges that matter
  coverage: cov.toLowerCase().includes("gap") ? "gaps — read reported ranges" : "clean",
};
```

## R2 — postgres query → filter → counts

Verified live 2026-11-27 (profile `example-app` → Staging container example-app-postgres-1:5499, db example-app_t_main_warehouse; 6288 products, 2 queries + parse + counts in one script).

Setup once per stack: `npx -y @microsoft/postgres-mcp connection add <name> "postgresql://<user>@<host>:<port>/<db>"` then `connection set-password <name>` (password goes to macOS Keychain; the MCP server picks up `~/.postgres-mcp/connections.yaml` on its own — no mcp.json edit).

Quirks (all hit live):
- Tool results arrive as a STRING: a JSON block followed by `\nstructuredContent:` + a duplicate. Split on `\nstructuredContent:` and `JSON.parse` the first part — reading `r.errorMessage` off the raw string silently yields `undefined` and the script returns empty rows.
- Params are camelCase: `connectionId`, NOT `connection_id`. connectionId format: `postgres-mcp/<profileUuid>/<db>`.
- An EMPTY result set comes back as error `{ errorMessage: "No result found." }` — treat it as zero rows, not a failure.
- `validationQueries` is demanded for every literal value in the SQL (metadata-schema literals excepted in practice); pass `[]` when there are no literals.
- SQL must be a single read-only statement, beautified style (newlines/tabs).

```js
const c = await tools.mcp__postgres({ tool: "postgres_mcp_connect", args: { profileId: "<id from list_connection_profiles>", database: "<db>" } });
const cid = (String(c).match(/"connectionId"\s*:\s*"([^"]+)"/) || [])[1];
const q = async (sql) => {
  const raw = await tools.mcp__postgres({ tool: "postgres_mcp_query", args: { connectionId: cid, query: sql, validationQueries: [] } })
    .catch(e => JSON.stringify({ errorMessage: String(e).slice(0, 150) }));
  let s = typeof raw === "string" ? raw : JSON.stringify(raw);
  const r = JSON.parse(s.split("\nstructuredContent:")[0]);
  if (r.errorMessage === "No result found.") return [];            // empty set
  if (r.errorMessage) return { err: r.errorMessage.slice(0, 120) };
  const txt = String(r.results || "").trim().split("\n");           // results are CSV text: header\nrows
  const header = txt[0].split(",");
  return txt.slice(1).map(l => Object.fromEntries(header.map((h, i) => [h, l.split(",")[i]])));
};
const rows = await q(`SELECT\n\tdeleted, count(*) AS n\nFROM inventory.products\nGROUP BY deleted;`);
return { total: rows.length, offenders: rows.slice(0, 5) };        // filter/aggregation happens in the SQL or here
```

## R3 — GitHub triage fan-out (N repos, one round-trip)

Verified live 2026-11-27 (5 repos, 5/5 fulfilled in 0.6s via the Staging-routed github server). Quirks: tool names are prefixed (`github_list_issues`, `github_search_repositories`); the server is GraphQL-backed so enum args are UPPERCASE (`state: "OPEN"` — lowercase `"open"` fails schema validation); there is no `github_list_repositories` — discover repos with `github_search_repositories` + `user:<owner>`. Large tool results get indexed instead of returned inline — recover names via `ctx_search`, or keep per-call output small (`per_page` low).

```js
const repos = ["repo-a", "repo-b", "repo-c"];
const all = await Promise.allSettled(repos.map(r =>
  tools.mcp__github({ tool: "github_list_issues", args: { owner: "me", repo: r, state: "OPEN", per_page: 20 } })));
const picks = all.flatMap((r, i) => {
  if (r.status !== "fulfilled") return [{ repo: repos[i], error: String(r.reason).slice(0, 100) }];
  const items = (String(r.value).match(/"number"\s*:\s*\d+/g) || []).slice(0, 3); // whatever filter the task needs
  return items.length ? items.map(n => ({ repo: repos[i], issue: n })) : [{ repo: repos[i], issue: "none open" }];
});
return { scanned: repos.length, fulfilled: all.filter(r => r.status === "fulfilled").length, fanout: picks };
```

## R4 — SSH multi-command health probe

Verified live 2026-11-26. Tool name is `ssh_execute` (the `execute` shorthand fails).

```js
const cmds = ["systemctl --failed --no-pager", "df -h / | tail -1", "journalctl -p err -n 5 --no-pager"];
const out = await Promise.allSettled(cmds.map(c => tools.mcp__remote_ssh({ tool: "ssh_execute", args: { command: c } })));
return out.map((r, i) => ({ cmd: cmds[i],
  verdict: r.status === "fulfilled" ? String(r.value).replace(/\s+/g, " ").slice(0, 160) : "ERR " + String(r.reason).slice(0, 100) }));
```

## R5 — session-start prefetch (skip later discovery lookups)

```js
const namespaces = ["mcp__github", "mcp__postgres", "mcp__codebase_memory_mcp", "mcp__remote_ssh"];
const descs = await Promise.allSettled(namespaces.map(n => describeNamespace(n)));
const brief = Object.fromEntries(descs.map((d, i) => [namespaces[i],
  d.status === "fulfilled" ? { tools: (d.value?.tools || []).slice(0, 25) } : "unavailable"])); // tools are plain name strings
store("ns_brief", brief);          // later scripts: load("ns_brief") instead of describeTool round-trips
return { cached: Object.keys(brief).length };
```

## R6 — classifier triage filter (filter N items without reading them)

Verified live 2026-11-26 (openrouter/d1-latest; `getModelOfType` returns catalog entries without credentials — always use `getAvailableOfType`).

```js
const avail = await models.getAvailableOfType("classifier");
if (!avail.length) return "no classifier — filter manually";
const verdicts = await Promise.all(items.map(it => models.classify(avail[0], { state: { it },
  questions: { keep: { type: "bool", instructions: "<what counts>", criteria: { true: "<keep>", false: "<drop>" } } } })));
const kept = items.filter((_, i) => verdicts[i].answers?.keep?.probability > 0.8);
return { scanned: items.length, kept: kept.slice(0, 5) };  // model reads 5 items, not N
```

Verified live: R1 (77.9% char reduction, Example.bg evidence chain), R2 (2026-11-27, example-app profile: connect → 2 queries → parse → counts, one script), R3 (2026-11-27, 5-repo issue fan-out via Staging github server), R4 (production SSH probe: 2 commands, verdicts only), R5 (4 namespaces cached in 0.3s), R6 (classifier triage 0.96/0.01/0.95 on 3 items), R8 (2026-11-27, 3 inspo vibe-searches in one script, 3.8s).

## R7 — Orca coordinator repo sweep (bash-side, 11 repos in one round-trip)

For Orca work: status comments, worktree lists, repo refs across the whole portfolio. Runs through `bash`/`ctx_batch` — codemode has no network and Orca state lives in its CLI.

```bash
# one ctx_batch command set, several queries; only the answers come back:
orca worktree list --json --all
orca repo list --json
orca ports --json
```

then in the same `ctx_batch` `queries` field: "which worktrees are in-progress", "which repos lack a browser profile", "stale worktrees older than a week". Never pipe raw JSON of 11 repos into the conversation.

Verified live 2026-11-26: same shape produced this session's repo-state facts; the batch/queries pattern is the standing one in AGENTS.md.

## R8 — design-research fan-out (inspo / awwwards / chrome-devtools)

Verified live 2026-11-27 (3 inspo vibe-searches in one script, 3.8s). Proxy naming rule: `tools.mcp__<server>({ tool: "<name>", args })` where `<name>` is the tool name **minus** the `mcp__<server>__` prefix from `describeNamespace()` — e.g. inspo's underlying names already carry `inspo_`, chrome-devtools' do not.

```js
// 1. vibe-search N directions in parallel
const dirs = ["SaaS pricing dark", "fashion editorial", "dev tool landing"];
const hits = await Promise.allSettled(dirs.map(d =>
  tools.mcp__inspo({ tool: "inspo_search_screens", args: { query: d, limit: 3 } })));
// 2. pull design systems only for the picks (second wave, in the same script)
const picks = hits.filter(h => h.status === "fulfilled").slice(0, 2);
const ds = await Promise.allSettled(picks.map(() =>
  tools.mcp__inspo({ tool: "inspo_get_design_system", args: { /* id from wave 1 */ } })));
// 3. awwwards DNA in the same script
const dna = await tools.mcp__awwwards({ tool: "search_sites", args: { /* query */ } });
// 4. own-page screenshots: tools.mcp__chrome_devtools({ tool: "take_screenshot", args: { url } }) → image()
return hits.map((h, i) => ({ dir: dirs[i],
  axes: (String(h.status === "fulfilled" ? h.value : "").match(/"axes": "[^"]+/) || [""])[0] }));
```

Images never enter context as text: forward via `image()`, which also saves them to a temp path.

## R9 — URL research fan-out (bash-side; codemode has no network)

The standing research pattern (verified repeatedly in session work): N URLs, one `ctx_execute`, strip tags, print only the answer.

```bash
curl -sL --max-time 25 URL1 URL2 URL3 | python3 -c "
import sys,html,re
t=sys.stdin.read()
t=re.sub(r'<(script|style|nav|footer|header)[^>]*>.*?</\\1>','',t,flags=re.S|re.I)
t=re.sub(r'<[^>]+>',' ',t); t=html.unescape(t)
t=re.sub(r'[ \\t]+',' ',t); t=re.sub(r'\\n\\s*\\n+','\\n',t)
print(t[:6000])"
```

Then extract the answer with grep/sed/python in the same script — never paste raw HTML into the conversation.

## R10 — one-call fleet sweep (ALL MCP servers in one script)

Verified live 2026-11-27 (16 servers reachable, 7 live pings, 3,875 chars kept out of context, one call). The "new way" from the explainers, proven on our stack. Saved as a runnable script: `run_saved_script` name="fleet-ping" (ARGS.servers to select, ARGS.ping to override pings). Use it for status sweeps; never paste the raw per-server JSON.

**Large child results get context-mode'd**: outputs over ~20KB from nested tool calls are indexed instead of returned (the ctx_search trailer appears inside script variables) — aggregate IN the tool call or keep limits small; don't try to parse the trailer.

## Bash-side equivalent (no codemode needed)

Large CLI/Orca/orca-CLI output: `ctx_execute` with a script that prints only the answer, or `ctx_batch` with one command set + several queries. Same threshold, same rubric.
