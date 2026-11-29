// @description Session-start prefetch: caches top MCP namespaces into store("ns_brief") so later scripts skip discovery lookups. No ARGS needed.
// @param namespaces (optional): array of mcp__<server> namespace names (default: the four hot ones)
// @requires *:read
const namespaces = ARGS.namespaces || ["mcp__github", "mcp__postgres", "mcp__codebase_memory_mcp", "mcp__<ssh-server1>"];
const descs = await Promise.allSettled(namespaces.map(n => describeNamespace(n)));
const brief = Object.fromEntries(descs.map((d, i) => [namespaces[i],
  d.status === "fulfilled" ? { tools: (d.value?.tools || []).slice(0, 25) } : "unavailable"]));
store("ns_brief", brief);
return { cached: Object.keys(brief).length,
  per_ns: Object.entries(brief).map(([k, v]) => `${k}: ${v === "unavailable" ? "unavailable" : (v.tools || []).length + " tools"}`) };
