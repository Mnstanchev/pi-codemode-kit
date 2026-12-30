// @description Per-day audit of all pi sessions (terminal + Orca worktrees):
// cost, purpose, top tools, real guard/sleep warnings, classified rejections
// (secret-denials / aborts / merge-conflict dumps). Replaces the hand-written
// JSONL scanners used on 2026-11-29; the scanner lives in kit
// bin/session-audit.js so it can use fs directly. ARGS: {day?: "YYYY-MM-DD"}
// @tools: ctx_execute (shell)
const day = (ARGS.day || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, "");
const out = await tools.ctx_execute({
  language: "shell",
  code: `node "$HOME/pi-codemode-kit/bin/session-audit.js" ${day}`,
  intent: "session audit per session cost warnings rejections",
  timeoutMs: 120000,
});
return String(typeof out === "string" ? out : (out && out.output) || out).split("\n").slice(0, 25).join("\n").slice(0, 2200);
