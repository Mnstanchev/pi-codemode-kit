// @description One-call repo map: architecture summary (entry points, modules) from the graph after reindex. ARGS: { project: string, path?: string }
// @requires get_architecture
const proj = ARGS.project;
if (!proj) return "ERR: pass project";
function textOf(r) {
  try { if (r && r.content) return r.content.map((c) => c.text || "").join("\n"); } catch {}
  return String(r);
}
const raw = textOf(await tools.get_architecture({ project: proj, path: ARGS.path || "" }));
return raw.split("\n").slice(0, 60).join("\n").slice(0, 2000);
