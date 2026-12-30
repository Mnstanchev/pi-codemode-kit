// @description One-call "where is X": graph search -> top path:line hits. Use for every where/what/which-defines question BEFORE grep or file reads. ARGS: { query?: string, name_pattern?: string, project: string, file_pattern?: string, limit?: number }
// @requires search_graph
const proj = ARGS.project;
if (!proj) return "ERR: pass project (from session-start graph_project)";
const args = { project: proj, limit: ARGS.limit || 5 };
if (ARGS.name_pattern) args.name_pattern = ARGS.name_pattern;
else if (ARGS.query) args.query = ARGS.query;
else return "ERR: pass query or name_pattern";
if (ARGS.file_pattern) args.file_pattern = ARGS.file_pattern;

function textOf(r) {
  try { if (r && r.content) return r.content.map((c) => c.text || "").join("\n"); } catch {}
  return String(r);
}
// Freshness: show the last indexed HEAD stamp for this project (written by reindex_repo).
let stampNote = "";
try {
  const key = String(proj).split(/[-_/]/).filter(Boolean).slice(-2).join("-");
  const st = await tools.ctx_execute({ language: "shell", timeoutMs: 8000,
    code: `s=$(ls ~/.pi/agent/graph-index/*.stamp 2>/dev/null | head -1); [ -n "$s" ] && printf '%s: %s' \"$(basename "$s" .stamp)\" \"$(cat "$s")\" || echo none` });
  stampNote = String(typeof st === "string" ? st : (st && st.output) || "").trim();
} catch {}
const raw = textOf(await tools.search_graph(args));
// Keep only the compact result rows (skip headers/boilerplate).
const lines = raw.split("\n").filter((l) => /\d+-\d+|\.\w+\s|results:/i.test(l)).slice(0, 20);
return ((lines.length ? lines : raw.split("\n").slice(0, 12)).join("\n") + (stampNote && stampNote !== "none" ? `\nindex: ${stampNote}` : "")).slice(0, 1800);
