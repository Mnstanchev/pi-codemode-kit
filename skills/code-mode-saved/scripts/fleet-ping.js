// @description One-call sweep across ALL MCP servers: parallel discovery + safe read-only pings. Returns a summary table. ARGS: {servers?: string[], ping?: {server: {tool, args}}} — customize pings per server. Disconnected servers are reported, never fatal.
// @param servers (optional): array of MCP server keys to discover (default: the full list)
// @param ping (optional): object of {server: {tool, args}} — the safe read-only pings to run
// @requires *:read
const t0 = Date.now();
// List YOUR servers here (or pass ARGS.servers). Names are the MCP server keys from mcp.json.
const servers = ARGS.servers || ["github", "chrome-devtools", "postgres", "git", "codebase-memory-mcp", "inspo", "awwwards"];
const descs = await Promise.allSettled(servers.map(s => describeNamespace(`mcp__${s.replace(/-/g, "_")}`)));
const catalog = {};
descs.forEach((d, i) => { catalog[servers[i]] = d.status === "fulfilled" ? (d.value?.tools || []).length : -1; });

// Safe read-only pings — one per server you want live data from. Adjust to your tools.
const pingDefs = ARGS.ping || {
  postgres: { tool: "postgres_mcp_list_connection_profiles", args: {} },
  codebase_memory_mcp: { tool: "list_projects", args: { limit: 3, metadata_only: true } },
};
const serverKeys = Object.keys(pingDefs);
const results = await Promise.allSettled(serverKeys.map(k => {
  const def = pingDefs[k];
  const t = tools[`mcp__${k.replace(/-/g, "_")}`];
  return t ? t({ tool: def.tool, args: def.args }) : Promise.reject(new Error(`no proxy for ${k}`));
}));
const live = results.map((r, i) => ({
  server: serverKeys[i],
  data: r.status !== "fulfilled" ? `FAILED: ${String(r.reason).slice(0, 60)}` : String(r.value).replace(/\s+/g, " ").slice(0, 90),
}));

return {
  wall_seconds: Math.round((Date.now() - t0) / 100) / 10,
  reachable: Object.entries(catalog).filter(([, n]) => n > 0).map(([s, n]) => `${s}(${n})`),
  disconnected: Object.entries(catalog).filter(([, n]) => n <= 0).map(([s]) => s),
  live_data: live,
};
