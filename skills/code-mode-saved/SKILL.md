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
const qn = (String(g).match(/(Users-stanchito[\w.-]+) \(/) || [])[1];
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

## ns-brief-prefetch (session start, cheap discovery cache)

Works as of 2026-11-26. Quirks: `describeNamespace().tools` is an array of plain name strings, not objects; some namespaces are empty until their backend connects.

```js
// @options: {"max_output_tokens": 800, "timeout_ms": 60000}
const namespaces = ["mcp__github", "mcp__postgres", "mcp__codebase_memory_mcp", "mcp__dikrasin_ssh"];
const descs = await Promise.allSettled(namespaces.map(n => describeNamespace(n)));
const brief = Object.fromEntries(descs.map((d, i) => [namespaces[i],
  d.status === "fulfilled" ? { tools: (d.value?.tools || []).slice(0, 25) } : "unavailable"]));
store("ns_brief", brief);
return { cached: Object.keys(brief).length };
```
