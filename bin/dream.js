#!/usr/bin/env node
// dream v2 — sleep-time BELIEF-DELTA consolidation over our own transcripts
// (2.1: Nous/sleep-time compute #90, replaces fact dumps). Deterministic, no
// model calls. v1 dumped raw candidate lists every run; v2 keeps a persistent
// prior state (~/.pi/agent/dreams/state.json) and writes only DELTAS:
//   ↑ belief gained  (candidate absent from prior)
//   ↓ belief dropped (was in prior, absent now — decay signal)
//   Δ belief shifted (guard action-rate moved ≥20pp)
// Task-aware filter (ARG task=<substring>): only sessions whose first user
// purpose matches the substring feed hint/recipe deltas — sleep-time is for
// the CURRENT task line, not the whole org's history.
// Output: ~/.pi/agent/dreams/<date>.md (deltas) + state.json (posterior).
// Prints <=20 lines.
const fs = require("fs"), path = require("path");
const HOME = process.env.HOME;
const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith("--") ? [a.slice(2), arr[i + 1]] : []).filter(e => e.length));
const days = Number(args.days || process.argv[2] || 3);
const task = (args.task || "").toLowerCase();
const since = Date.now() - days * 864e5;
const root = path.join(HOME, ".pi/agent/sessions");
const dreamDir = path.join(HOME, ".pi/agent/dreams");
fs.mkdirSync(dreamDir, { recursive: true });
const statePath = path.join(dreamDir, "state.json");
const prior = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : { hints: {}, recipes: {}, quirks: {}, guardRate: {}, ts: null };

const scan = { hints: {}, recipes: {}, quirks: {}, guardPatterns: {}, hintMentions: {} };
const sessionPurposes = []; // for task-aware filtering provenance
for (const d of fs.readdirSync(root)) {
  const dp = path.join(root, d);
  if (!fs.statSync(dp).isDirectory()) continue;
  const repo = d.replace(/^--Users-stanchito(-orca-(workspaces|projects)-)?/, "").replace(/--$/, "") || "~";
  for (const f of fs.readdirSync(dp)) {
    const fp = path.join(dp, f);
    try { if (fs.statSync(fp).mtimeMs < since) continue; } catch { continue; }
    let purpose = "", inTaskSession = true;
    const local = { hints: {}, recipes: {}, quirks: {}, guards: {}, hintMentions: {} };
    let prevAssistantText = "";
    let purposeDone = false;
    for (const line of fs.readFileSync(fp, "utf8").split("\n")) {
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.type !== "message") continue;
      const m = j.message || {};
      if (m.role === "toolResult" && m.isError) {
        const t = String(typeof m.content === "string" ? m.content : (m.content || []).map(p => p.text || "").join(" "));
        const key = t.replace(/\s+/g, " ").slice(0, 80);
        local.hints[key] = local.hints[key] || new Set(); local.hints[key].add(m.toolName);
      }
      if (m.role === "assistant" && Array.isArray(m.content)) {
        let text = "", calls = [];
        for (const p of m.content) {
          if (p.type === "text") text += p.text || "";
          if (p.type === "toolCall") calls.push(`${p.name}:${JSON.stringify(p.arguments ?? {}).slice(0, 120)}`);
        }
        if (/GUARD STEER|Discovery ladder|Sleep-poll|Marathon session/.test(prevAssistantText) && calls.length) {
          const guard = /ladder/i.test(prevAssistantText) ? "ladder" : /sleep/i.test(prevAssistantText) ? "sleep" : "other";
          local.guards[guard] = local.guards[guard] || { fired: 0, acted: 0 };
          local.guards[guard].fired++;
          if (calls.some(c => /codemode|ctx_|run_saved|search_graph|mcp__codebase/.test(c))) local.guards[guard].acted++;
        }
        for (const c of calls) local.recipes[c] = (local.recipes[c] || 0) + 1;
        for (const hm of text.matchAll(/hints\/([a-z_]+)\.md/g)) local.hintMentions[hm[1]] = (local.hintMentions[hm[1]] || 0) + 1;
        for (const rm of text.matchAll(/(?:read|grep)[^\n]{0,40}?((?:[\w./-]+\/){1,3}[\w.-]+\.(?:ts|js|py|json|md|sh|yaml))/g)) {
          local.quirks[repo + "::" + rm[1]] = (local.quirks[repo + "::" + rm[1]] || 0) + 1;
        }
        prevAssistantText = text;
      }
      if (m.role === "user" && !purposeDone) {
        const t = typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map(p => p.text || "").join(" ") : "";
        if (t && !t.startsWith("<") && t.length > 8) { purpose = t.replace(/\s+/g, " ").slice(0, 90); purposeDone = true; }
      }
    }
    // task-aware filter: when ARG task= given, only matching sessions contribute hints/recipes
    const relevant = !task || purpose.toLowerCase().includes(task);
    sessionPurposes.push({ f: f.slice(0, 20), purpose: purpose.slice(0, 60), relevant });
    if (!relevant) continue;
    for (const [k, tools] of Object.entries(local.hints)) scan.hints[k] = { n: (scan.hints[k]?.n || 0) + 1, tools: [...tools] };
    for (const [k, c] of Object.entries(local.recipes)) scan.recipes[k] = (scan.recipes[k] || 0) + c;
    for (const [k, c] of Object.entries(local.quirks)) scan.quirks[k] = (scan.quirks[k] || 0) + c;
    for (const [g, v] of Object.entries(local.guards)) {
      const cur = scan.guardPatterns[g] || { fired: 0, acted: 0 };
      cur.fired += v.fired; cur.acted += v.acted; scan.guardPatterns[g] = cur;
    }
    for (const [h, c] of Object.entries(local.hintMentions)) scan.hintMentions[h] = (scan.hintMentions[h] || 0) + c;
  }
}

// --- belief deltas vs prior --------------------------------------------------
const lines = [`DREAM ${new Date().toISOString().slice(0, 10)} (window ${days}d${task ? `, task=${task}` : ", all tasks"}) — BELIEF DELTAS, not dumps`];
let deltaCount = 0;
const priorHints = prior.hints || {}, priorRecipes = prior.recipes || {}, priorQuirks = prior.quirks || {};

// ↑ new hint beliefs: repeated errors ≥2 sessions, absent from prior
lines.push("HINT BELIEFS (repeated errors → candidate rules):");
for (const [k, v] of Object.entries(scan.hints)) {
  if (v.n < 2) continue;
  if (!priorHints[k]) { lines.push(`  ↑ gained: ${v.n}x [${v.tools}] ${k.slice(0, 66)}`); deltaCount++; }
}
// ↓ dropped: in prior, quiet now
for (const [k, v] of Object.entries(priorHints)) {
  if (!scan.hints[k] && v.n >= 2) { lines.push(`  ↓ dropped (was ${v.n}x): ${k.slice(0, 70)}`); deltaCount++; }
}
// recipes
for (const [k, c] of Object.entries(scan.recipes)) {
  if (c >= 3 && !priorRecipes[k]) { lines.push(`  ↑ recipe: ${c}x ${k.slice(0, 70)}`); deltaCount++; }
}
// quirks
for (const [k, c] of Object.entries(scan.quirks)) {
  if (c >= 3 && !priorQuirks[k]) { lines.push(`  ↑ re-learned: ${c}x ${k.slice(0, 70)}`); deltaCount++; }
}
// guard rate deltas ≥20pp
lines.push("GUARD RATE DELTAS (action-rate shift ≥20pp):");
for (const [g, v] of Object.entries(scan.guardPatterns)) {
  const rate = v.fired ? Math.round(100 * v.acted / v.fired) : 0;
  const pr = prior.guardRate?.[g];
  if (pr === undefined) { lines.push(`  Δ baseline ${g}: rate=${rate}% (fired=${v.fired})`); deltaCount++; }
  else if (Math.abs(rate - pr) >= 20) { lines.push(`  Δ ${g}: ${pr}%→${rate}% (fired=${v.fired}) ${rate > pr ? "<< more effective" : "<< decaying, demote?"}`); deltaCount++; }
}
if (deltaCount === 0) lines.push("  (no belief deltas — posterior matches prior; nothing to write)");

// persist posterior + dated dream file
const posterior = {
  ts: new Date().toISOString(), windowDays: days, task,
  hints: Object.fromEntries(Object.entries(scan.hints).filter(([, v]) => v.n >= 2).map(([k, v]) => [k, { n: v.n, tools: v.tools }])),
  recipes: Object.fromEntries(Object.entries(scan.recipes).filter(([, c]) => c >= 3).map(([k, c]) => [k, c])),
  quirks: Object.fromEntries(Object.entries(scan.quirks).filter(([, c]) => c >= 3).map(([k, c]) => [k, c])),
  guardRate: Object.fromEntries(Object.entries(scan.guardPatterns).map(([g, v]) => [g, v.fired ? Math.round(100 * v.acted / v.fired) : 0])),
  hintMentions: scan.hintMentions,
  sessionPurposes: sessionPurposes.slice(0, 40),
};
try {
  fs.writeFileSync(path.join(dreamDir, new Date().toISOString().slice(0, 10) + ".md"),
    lines.join("\n") + `\n\nSESSION FILTER (${sessionPurposes.filter(s => s.relevant).length}/${sessionPurposes.length} sessions task-relevant):\n` +
    JSON.stringify(posterior, null, 1).slice(0, 40000));
  fs.writeFileSync(statePath, JSON.stringify(posterior, null, 1));
} catch {}
console.log(lines.slice(0, 20).join("\n"));
