#!/usr/bin/env node
// dream — sleep-time compute over our own transcripts (2026-11-29 items
// 37/38/44/54/55; Letta/Anthropic Nov 2026). Deterministic — script before
// model, per our own rule. Reads the last N days of session JSONLs + usage
// ledger and distills:
//   1. repeated errors           -> hints/<ns>.md proposals
//   2. repeated (tool,args)      -> recipe candidates
//   3. NEW guard-fire patterns   -> eval-case suggestions (item 38)
//   4. per-repo re-learned files -> .pi-quirks.md content (item 44)
//   5. per-guard action rate     -> notification calibration (item 54)
//   6. hint adoption / dead hints -> prune list (item 55)
// Writes ~/.pi/agent/dreams/<date>.md and prints <=20 lines. No model calls.
const fs = require("fs"), path = require("path"), cp = require("child_process");
const HOME = process.env.HOME;
const days = Number(process.argv[2] || 3);
const since = Date.now() - days * 864e5;
const root = path.join(HOME, ".pi/agent/sessions");
const out = { hints: {}, recipes: {}, quirks: {}, guardPatterns: {}, hintMentions: {} };

for (const d of fs.readdirSync(root)) {
  const dp = path.join(root, d);
  if (!fs.statSync(dp).isDirectory()) continue;
  const repo = d.replace(/^--Users-stanchito(-orca-(workspaces|projects)-)?/, "").replace(/--$/, "") || "~";
  for (const f of fs.readdirSync(dp)) {
    const fp = path.join(dp, f);
    try { if (fs.statSync(fp).mtimeMs < since) continue; } catch { continue; }
    let prevAssistantText = "";
    for (const line of fs.readFileSync(fp, "utf8").split("\n")) {
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.type !== "message") continue;
      const m = j.message || {};
      if (m.role === "toolResult" && m.isError) {
        const t = String(typeof m.content === "string" ? m.content : (m.content || []).map(p => p.text || "").join(" "));
        const key = t.replace(/\s+/g, " ").slice(0, 80);
        if (out.hints[key]) out.hints[key].push(m.toolName); else out.hints[key] = [m.toolName];
      }
      if (m.role === "assistant" && Array.isArray(m.content)) {
        let text = "", calls = [];
        for (const p of m.content) {
          if (p.type === "text") text += p.text || "";
          if (p.type === "toolCall") calls.push(`${p.name}:${JSON.stringify(p.arguments ?? {}).slice(0, 120)}`);
        }
        // notification action rate (item 54): guard text in prev turn -> did the
        // assistant change behavior next turn (call mix changed)?
        if (/GUARD STEER|Discovery ladder|Sleep-poll|Marathon session/.test(prevAssistantText) && calls.length) {
          const guard = /ladder/i.test(prevAssistantText) ? "ladder" : /sleep/i.test(prevAssistantText) ? "sleep" : "other";
          out.guardPatterns[guard] = out.guardPatterns[guard] || { fired: 0, acted: 0 };
          out.guardPatterns[guard].fired++;
          if (calls.some(c => /codemode|ctx_|run_saved|search_graph|mcp__codebase/.test(c))) out.guardPatterns[guard].acted++;
        }
        for (const c of calls) out.recipes[c] = (out.recipes[c] || 0) + 1;
        // hint adoption (item 55): mentions of hint files in assistant text
        for (const hm of text.matchAll(/hints\/([a-z_]+)\.md/g)) out.hintMentions[hm[1]] = (out.hintMentions[hm[1]] || 0) + 1;
        // re-learned repo files (item 44): same file read/grep'd >=3 times across window
        for (const rm of text.matchAll(/(?:read|grep)[^\n]{0,40}?((?:[\w./-]+\/){1,3}[\w.-]+\.(?:ts|js|py|json|md|sh|yaml))/g)) {
          out.quirks[repo + "::" + rm[1]] = (out.quirks[repo + "::" + rm[1]] || 0) + 1;
        }
        prevAssistantText = text;
      }
    }
  }
}
// new guard-fire patterns -> eval-case suggestions (item 38): guard types seen
// today but absent from merge_train_evals (E1-E6 cover prompts/workers/docker/
// master/guards-24h; a NEW kind = pattern worth an eval)
const knownGuards = ["prompt", "worker", "handle", "docker", "master", "guard"];
const newKinds = Object.keys(out.guardPatterns).filter(g => !knownGuards.some(k => g.includes(k)));

const lines = [];
lines.push(`DREAM ${new Date().toISOString().slice(0, 10)} (window ${days}d)`);
const topHints = Object.entries(out.hints).filter(([, v]) => v.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 5);
if (topHints.length) { lines.push("HINT PROPOSALS (repeat errors):"); topHints.forEach(([k, v]) => lines.push(`  ${v.length}x [${[...new Set(v)]}] ${k.slice(0, 70)}`)); }
const topRecipes = Object.entries(out.recipes).filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 4);
if (topRecipes.length) { lines.push("RECIPE CANDIDATES (>=3 identical calls):"); topRecipes.forEach(([k, c]) => lines.push(`  ${c}x ${k.slice(0, 80)}`)); }
const topQuirks = Object.entries(out.quirks).filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 5);
if (topQuirks.length) { lines.push(".pi-quirks candidates (re-learned files):"); topQuirks.forEach(([k, c]) => lines.push(`  ${c}x ${k.slice(0, 80)}`)); }
if (newKinds.length) lines.push(`EVAL-CASE suggestions: new guard pattern kinds ${newKinds.join(",")} (item 38)`);
lines.push("NOTIFICATION CALIBRATION (item 54):");
for (const [g, v] of Object.entries(out.guardPatterns)) {
  const rate = v.fired ? Math.round(100 * v.acted / v.fired) : 0;
  lines.push(`  ${g}: fired=${v.fired} acted=${v.acted} rate=${rate}%${rate < 20 ? "  << demote to ledger-only" : rate >= 60 ? "  << effective" : ""}`);
}
const deadHints = Object.keys(out.hintMentions).length
  ? "hint mentions: " + JSON.stringify(out.hintMentions)
  : "no hint-file mentions in window (item 55: check hints for pruning)";
lines.push("HINT ADOPTION: " + deadHints);

// persist full distillation
try {
  const dir = path.join(HOME, ".pi/agent/dreams");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, new Date().toISOString().slice(0, 10) + ".md"),
    lines.join("\n") + "\n\nFULL:\n" + JSON.stringify(out, null, 1).slice(0, 40000));
} catch {}
console.log(lines.slice(0, 18).join("\n"));
