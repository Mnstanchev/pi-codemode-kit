#!/usr/bin/env node
// session-audit — per-day audit of pi sessions (terminal + Orca worktrees).
// Reads ~/.pi/agent/sessions/*/<date>*.jsonl and prints a <20-line summary:
// per-session cost / purpose / top tools / real guard+sleep warnings /
// classified rejections. Usage: node session-audit.js [YYYY-MM-DD] (default: today)
const fs = require("fs"), path = require("path");
const day = process.argv[2] || new Date().toISOString().slice(0, 10);
const root = path.join(process.env.HOME, ".pi/agent/sessions");
const sessions = [];
for (const d of fs.readdirSync(root)) {
  const dp = path.join(root, d);
  if (!fs.statSync(dp).isDirectory()) continue;
  for (const f of fs.readdirSync(dp)) {
    if (!f.startsWith(day)) continue;
    let compactions = 0;
    const s = { d: d.replace(/^--Users-stanchito/, "~").replace(/--$/, "") || "~/", f, cost: 0, purpose: "", models: new Set(), tools: {}, guardReal: 0, sleepReal: 0, denied: 0, aborted: 0, conflicts: 0, first: "" };
    for (const line of fs.readFileSync(path.join(dp, f), "utf8").split("\n")) {
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.type !== "message") { if (j.type === "model_change" && j.modelId) s.models.add(j.modelId); if (j.type === "compaction") compactions++; continue; }
      const m = j.message || {};
      if (m.usage && m.usage.cost) s.cost += m.usage.cost.total || 0;
      if (m.role === "user" && !s.purpose) {
        const t = typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map(p => p.text || "").join(" ") : "";
        if (t && !t.startsWith("<") && t.length > 8) s.purpose = t.replace(/\s+/g, " ").slice(0, 90);
      }
      if (m.role === "assistant" && Array.isArray(m.content)) for (const p of m.content) {
        if (p.type === "toolCall" || p.type === "tool_use") { const n = p.name || "?"; s.tools[n] = (s.tools[n] || 0) + 1; }
        if (p.type === "text" && /marathon session|guard tripped|sleep-poll again|prime model cost|discovery ladder/i.test(p.text || "")) s.guardReal++;
      }
      if (m.role === "toolResult") {
        const t = String(typeof m.content === "string" ? m.content : (m.content || []).map(p => p.text || "").join(" "));
        if (m.isError) {
          if (/secret-guard|access denied/i.test(t)) s.denied++;
          else if (/aborted|cancelled/i.test(t)) s.aborted++;
        }
        if (t.includes("<<<<<<<") && t.includes(">>>>>>>")) s.conflicts++;
        if (/marathon session|guard tripped|sleep-poll|prime model cost/i.test(t) && m.isError === undefined) { /* injection text, not a guard fire */ }
      }
      // steering injections (system/user role with guard text) count as real fires
      if ((m.role === "system" || (m.role === "user" && m.isMeta)) && /guard tripped|marathon session|sleep-poll|prime model cost/i.test(JSON.stringify(m.content || ""))) s.guardReal++;
      if (/sleep-poll/i.test(JSON.stringify(m.content || "")) && (m.role === "system")) s.sleepReal++;
      if (j.timestamp) if (!s.first) s.first = j.timestamp;
    }
    sessions.push(s);
  }
}
sessions.sort((a, b) => a.first.localeCompare(b.first));
const tot = sessions.reduce((a, s) => a + s.cost, 0);
console.log(`SESSION AUDIT ${day}: ${sessions.length} sessions, $${tot.toFixed(2)}`);
for (const s of sessions) {
  const top = Object.entries(s.tools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n}:${c}`).join(" ");
  const flags = [];
  if (s.guardReal) flags.push(`GUARDx${s.guardReal}`);
  if (s.sleepReal) flags.push(`SLEEPx${s.sleepReal}`);
  if (s.denied) flags.push(`DENIEDx${s.denied}`);
  if (s.aborted) flags.push(`ABORTx${s.aborted}`);
  if (s.conflicts) flags.push(`CONFLICTx${s.conflicts}`);
    if (compactions) flags.push(`COMPACTx${compactions}`);
  console.log(`${s.first.slice(11, 16)} $${s.cost.toFixed(3)} ${s.models.size ? [...s.models][0].split("/").pop() : "?"} [${flags.join(" ") || "clean"}] ${s.d} :: ${s.purpose || s.f.slice(11, 27)}`);
  if (top) console.log(`   ${top}`);
}
const sum = sessions.reduce((a, s) => ({ g: a.g + s.guardReal, sl: a.sl + s.sleepReal, de: a.de + s.denied, ab: a.ab + s.aborted, cf: a.cf + s.conflicts }), { g: 0, sl: 0, de: 0, ab: 0, cf: 0 });
console.log(`TOTALS guardFires=${sum.g} sleepPolls=${sum.sl} secretDenied=${sum.de} aborted=${sum.ab} conflictDumps=${sum.cf}`);
// Item 30: standing exemptions are always visible — a clean audit must never
// silently mean "guard off". Expired entries are called out.
try {
  const reg = fs.readFileSync(path.join(process.env.HOME, ".pi/agent/guard-exceptions.yml"), "utf8");
  const today = new Date().toISOString().slice(0, 10);
  const entries = [...reg.matchAll(/- id: (\S+)[\s\S]*?expires: (\S+)/g)];
  console.log(`EXEMPTIONS (${entries.length} standing):`);
  for (const [, id, exp] of entries) console.log(`  ${id} expires=${exp}${exp < today ? "  << EXPIRED — review" : ""}`);
} catch { /* registry absent — nothing to show */ }
