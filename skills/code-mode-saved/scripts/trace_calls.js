// @description One-call call graph: callers and/or callees of a function from the graph. ARGS: { project: string, function_name: string, direction?: "inbound"|"outbound"|"both", depth?: number, limit?: number }
// @requires trace_path
const proj = ARGS.project;
const fn = ARGS.function_name;
if (!proj || !fn) return "ERR: pass project and function_name";
function textOf(r) {
  try { if (r && r.content) return r.content.map((c) => c.text || "").join("\n"); } catch {}
  return String(r);
}
const dir = ARGS.direction || "both";
const calls = dir === "both"
  ? [["inbound", await tools.trace_path({ project: proj, function_name: fn, direction: "inbound", depth: ARGS.depth || 3, limit: ARGS.limit || 8 })],
     ["outbound", await tools.trace_path({ project: proj, function_name: fn, direction: "outbound", depth: ARGS.depth || 3, limit: ARGS.limit || 8 })]]
  : [[dir, await tools.trace_path({ project: proj, function_name: fn, direction: dir, depth: ARGS.depth || 3, limit: ARGS.limit || 8 })]];
return calls.map(([d, r]) => `== ${d}\n` + textOf(r).split("\n").slice(0, 12).join("\n")).join("\n").slice(0, 1800);
