#!/usr/bin/env node
// pi-diff — compare two pi session JSONLs on the same task (2026-11-29 item
// 49). Prints tool mix, cost, turns, files touched, error counts — the leaner
// pattern feeds worker-spec improvements. Usage:
//   node pi-diff.js <sessionA.jsonl> <sessionB.jsonl>
const fs = require("fs");
function profile(file) {
  const p = { cost: 0, reqs: 0, turns: 0, tools: {}, files: new Set(), errors: 0, guards: 0 };
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type !== "message") continue;
    const m = j.message || {};
    if (m.usage?.cost) { p.cost += m.usage.cost.total || 0; if (m.role === "assistant") p.reqs++; }
    if (m.role === "assistant" && Array.isArray(m.content)) {
      p.turns++;
      for (const part of m.content) {
        if (part.type === "toolCall" || part.type === "tool_use") {
          const n = part.name || "?";
          p.tools[n] = (p.tools[n] || 0) + 1;
          for (const k of ["path", "file_path"]) {
            if (typeof part.arguments?.[k] === "string") p.files.add(part.arguments[k]);
          }
          const cmd = part.arguments?.command;
          if (typeof cmd === "string") for (const fm of cmd.matchAll(/(?:\s)([\w./~-]+\/[\w.-]+\.(?:ts|js|py|json|md|sh|yaml|swift))/g)) p.files.add(fm[1]);
        }
        if (part.type === "text" && /GUARD STEER|Marathon|Sleep-poll|Discovery ladder/.test(part.text || "")) p.guards++;
      }
    }
    if (m.role === "toolResult" && m.isError) p.errors++;
  }
  p.files = [...p.files];
  return p;
}
const A = profile(process.argv[2]), B = profile(process.argv[3]);
const fmt = (p, label) => {
  const top = Object.entries(p.tools).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, c]) => `${n}:${c}`).join(" ");
  return `${label}: $${p.cost.toFixed(3)} reqs=${p.reqs} turns=${p.turns} errors=${p.errors} guards=${p.guards} files=${p.files.length} | ${top}`;
};
console.log(fmt(A, "A"), "\n" + fmt(B, "B"));
const cheaper = A.cost <= B.cost ? "A" : "B";
const leaner = Object.values(A.tools).reduce((a, b) => a + b, 0) <= Object.values(B.tools).reduce((a, b) => a + b, 0) ? "A" : "B";
console.log(`VERDICT: cheaper=${cheaper} leaner-toolmix=${leaner}` +
  (cheaper === leaner ? ` — ${cheaper} is the pattern to encode in worker specs` : " — mixed: inspect per-dimension"));
const onlyA = A.files.filter(f => !B.files.includes(f)).slice(0, 4);
const onlyB = B.files.filter(f => !A.files.includes(f)).slice(0, 4);
if (onlyA.length) console.log("files only A:", onlyA.join(", "));
if (onlyB.length) console.log("files only B:", onlyB.join(", "));
