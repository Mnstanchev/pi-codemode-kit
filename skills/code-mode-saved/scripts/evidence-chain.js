// @description Codebase-memory evidence chain: search_graph -> trace_path -> get_code_snippet -> check_index_coverage in one pass. ARGS: {project, pattern?, fn?}. fn overrides the auto-picked symbol; auto-picker prefers nodes with real call edges (in/out > 0). Quirks: results are JSON-escaped text; check_index_coverage needs paths.
// @param project (required): codebase-memory project name, e.g. Users-<you>-<repo>
// @param pattern (optional): search_graph name_pattern regex (default: get|list|fetch|create|sync)
// @param fn (optional): function name to trace; auto-picked from the graph when omitted
// @param filePattern (optional): search_graph file_pattern, e.g. route or Handler
// @requires codebase_memory_mcp:read
const proj = ARGS.project || "<your-project>";
const pattern = ARGS.pattern || "get|list|fetch|create|sync";
const t0 = Date.now();
const g = String(await tools.search_graph({ project: proj, name_pattern: pattern, limit: 8, ...(ARGS.filePattern ? { file_pattern: ARGS.filePattern } : {}) }));
// results are JSON-escaped text (no real newlines): extract group headers "<qn> (<path>)" and prefer code files
const headers = [...g.matchAll(/(Users-stanchito[\w.-]+) \(([^)]+)\)/g)].map(m => ({ qn: m[1], path: m[2] }));
const code = headers.filter(o => /\.(ts|tsx|js|mts|mjs)$/i.test(o.path));
const pick = code.find(o => /api|route|handler|controller|service/i.test(o.path)) || code[0] || headers[0];
const qn = pick?.qn;
// fn: the function node inside the group ("POST Function 48-280 24 4"), not the path segment
let fn = ARGS.fn;
if (!fn && qn) {
  const gi = g.indexOf(qn);
  const seg = g.slice(gi, gi + 600);
  fn = (seg.match(/\s([\w$]+) (?:Function|Method) /) || [])[1] || qn.split(".").pop();
}
const trace = await tools.trace_path({ project: proj, function_name: fn, direction: "inbound", depth: 3, limit: 5 }).catch(e => `ERR ${e.message.slice(0, 100)}`);
const snip = qn ? await tools.get_code_snippet({ project: proj, qualified_name: qn }).catch(e => `ERR ${e.message.slice(0, 100)}`) : "";
const cov = await tools.check_index_coverage({ project: proj, paths: ["src"] });
return {
  symbol: qn, path: pick?.path, fn,
  trace_head: String(trace).slice(0, 300),
  snippet_lines: String(snip).split("\\n").length,
  coverage: String(cov).toLowerCase().includes("gap") ? "gaps — read reported ranges" : "clean",
  wall: Math.round((Date.now() - t0) / 100) / 10,
};
