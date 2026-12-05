// @description E2 typed cheat sheet: emits a .d.ts-style summary (tool names + descriptions) for one MCP namespace from ALL_TOOLS. ARGS: {server}. Save the returned text to skills/code-mode-saved/hints/<server>.md with a direct (user-approved) write — scripts cannot write files.
// @param server (required): namespace name, e.g. "postgres" or "codebase_memory_mcp"
const ns = String(ARGS.server || "").replace(/-/g, "_").replace(/^mcp__/, "");
if (!ns) return "usage: {server: '<namespace>'}";
const prefix = `mcp__${ns}__`;
// renamed tools→nsTools: a local `tools` shadows the wrapper's tools parameter and fails the async-body parse
const nsTools = ALL_TOOLS.filter((t) => (t.name || "").startsWith(prefix));
if (!nsTools.length) {
  const known = [...new Set(ALL_TOOLS.map((t) => (t.name || "").split("__")[1]).filter(Boolean))];
  return `no tools for ${ns}. known namespaces: ${known.join(", ")}`;
}
const lines = nsTools.map((t) => {
  const short = t.name.slice(prefix.length);
  const desc = (t.description || "").replace(/\s+/g, " ").trim().slice(0, 160);
  return `  ${short}: tool; // ${desc}`;
});
return [
  `# ${ns} — cheat sheet (generated from ALL_TOOLS; params via describeTool)`,
  `# edit-in-place: add required args, formats, limits, gotchas you hit in practice`,
  "",
  ...lines,
].join("\n");
