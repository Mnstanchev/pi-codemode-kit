// @description One-call file API: list symbols defined in a file (name, kind, lines) from the graph. No full-file read needed. ARGS: { project: string, path: string, limit?: number }
// @requires search_graph
const proj = ARGS.project;
const path = ARGS.path;
if (!proj || !path) return "ERR: pass project and path (repo-relative)";
function textOf(r) {
  try { if (r && r.content) return r.content.map((c) => c.text || "").join("\n"); } catch {}
  return String(r);
}
const raw = textOf(await tools.search_graph({ project: proj, file_pattern: path, limit: ARGS.limit || 40 }));
const lines = raw.split("\n").filter((l) => l.trim()).slice(0, 30);
return lines.join("\n").slice(0, 1800);
