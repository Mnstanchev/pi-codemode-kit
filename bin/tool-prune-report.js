#!/usr/bin/env node
// tool-prune-report — TokenEconomizer tool-pruning, automated (2026-11-29
// item 2). Joins (a) tools actually called (session JSONLs, window days) with
// (b) tools currently registered (mcp.json + pi defaults list passed in ARGV
// or auto-gathered). Prints never-used tools with call counts → prune list
// proposal. The 2026-11-29 manual diet cut 370→141 schemas; this keeps it
// continuous instead of one-off.
// Usage: node tool-prune-report.js [windowDays=30]
const fs = require("fs"), path = require("path");
const HOME = process.env.HOME;
const days = Number(process.argv[2] || 30);
const since = Date.now() - days * 864e5;
const root = path.join(HOME, ".pi/agent/sessions");
const used = new Map();
if (fs.existsSync(root)) {
  for (const d of fs.readdirSync(root)) {
    const dp = path.join(root, d);
    if (!fs.statSync(dp).isDirectory()) continue;
    for (const f of fs.readdirSync(dp)) {
      const fp = path.join(dp, f);
      try { if (fs.statSync(fp).mtimeMs < since) continue; } catch { continue; }
      const raw = fs.readFileSync(fp, "utf8");
      for (const m of raw.matchAll(/"type":"toolCall","id":"[^"]*","name":"([a-zA-Z0-9_.-]+)"/g)) {
        used.set(m[1], (used.get(m[1]) ?? 0) + 1);
      }
    }
  }
}
// Registered MCP tools come from the adapter cache; server names from mcp.json.
let servers = [];
try {
  const mcp = JSON.parse(fs.readFileSync(path.join(HOME, ".pi/agent/mcp.json"), "utf8"));
  servers = Object.keys(mcp.mcpServers ?? {});
} catch {}
console.log(`window=${days}d distinctToolsCalled=${used.size} mcpServers=${servers.length}`);
console.log("=== MCP servers with ZERO prefixed calls in window (candidate prune/disable) ===");
for (const s of servers) {
  // tool prefix normalizes hyphens to underscores (chrome-devtools → chrome_devtools)
  const prefix = `mcp__${s.replace(/-/g, "_")}`;
  let calls = 0;
  for (const [t, c] of used) if (t.startsWith(prefix)) calls += c;
  if (calls === 0) console.log(`  ${s}: 0 calls`);
}
console.log("=== top used tools ===");
[...used.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([t, c]) => console.log(`  ${c}x ${t}`));
