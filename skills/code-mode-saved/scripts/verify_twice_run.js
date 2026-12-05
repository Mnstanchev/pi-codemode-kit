// @options: {"timeout_ms": 120000}
// @description Production wrapper for verify-twice v2 (P0.7). The verifier
// declares timeout_ms=300000 (12 headless checks + flash grader), so the P3.5
// held-turn guard denies a direct run from a coordinator session. This wrapper
// makes it production-usable in two call shapes:
//   { path: "<VERIFICATION.md>", firstVerdict? }  → launches the verifier
//       detached with a unique marker. END THE TURN after this call.
//   { poll: true } → polls the marker (bounded ≤100s), returns the certificate
//       summary. If not done yet, returns "still running" — poll again later.
// ARGS: { path?: string, firstVerdict?: string, runCommands?: boolean, poll?: boolean }
// @tools: ctx_execute
// ctx_execute prefixes shell results with an "exit N · size" line — strip it before parsing
const shell = async (code, t) => String(await tools.ctx_execute({ language: "shell", code, timeoutMs: t ?? 20000, intent: "verify-twice production wrapper" })).replace(/^[^\n]*\n/, "");
const RUNNER = "/tmp/run-verify-twice.mjs";
const STATE = "/tmp/vt-run.json";

if (ARGS.poll) {
  const st = await shell(`cat ${STATE} 2>/dev/null || echo NONE`);
  if (!st.trim() || st.trim() === "NONE") return "verify_twice_run: no run in progress — launch one with { path: '<VERIFICATION.md>' } first";
  const s = JSON.parse(st.trim());
  let waited = 0;
  while (waited < 90) {
    const done = await shell(`[ -f ${s.marker} ] && echo YES || echo NO`, 5000);
    if (String(done).trim() === "YES") break;
    await shell("sleep 10", 15000);
    waited += 10;
  }
  const isDone = await shell(`[ -f ${s.marker} ] && echo YES || echo NO`, 5000);
  if (String(isDone).trim() !== "YES") {
    return { status: "still running", launched: s.ts, out: s.out, note: "poll again with { poll: true } — the verifier needs ~2-4 min" };
  }
  const raw = await shell(`cat ${s.out}`, 10000);
  let cert = null;
  try { cert = JSON.parse(String(raw).replace(/^EXIT=\d+\s*$/m, "").trim()); } catch { /* partial output */ }
  await shell(`rm -f ${s.marker} ${STATE}`, 5000);
  return {
    status: "complete", launched: s.ts, path: s.path,
    certificate: cert ? Object.fromEntries(["groundedVerdict", "groundedRatio", "freshVerdict", "agreement", "decision"].map((k) => [k, cert[k]])) : null,
    obligationsGrounded: cert ? (cert.obligations || []).filter((o) => o.grounded === true).length : null,
    refused: cert ? (cert.obligations || []).filter((o) => o.reason === "dangerous — refused").length : null,
    rawTail: String(raw).slice(-500),
  };
}

const p = ARGS.path;
if (!p) return "verify_twice_run: pass { path: '<VERIFICATION.md>' } to launch, or { poll: true } to poll";
const id = Date.now();
const marker = `/tmp/vt-${id}.done`;
const out = `/tmp/vt-${id}.out`;
const argsFile = `/tmp/vt-${id}.args.json`;
// Driver runs the real verify-twice body with a real ctx_execute (child_process) —
// the run-script.mjs pattern from the kit tests, as a standalone file.
const driver = `import { readFileSync } from "node:fs";
import { exec } from "node:child_process";
let src = readFileSync("/Users/stanchito/.pi/agent/skills/code-mode-saved/scripts/verify-twice.js", "utf8").replace(/^\\/\\/ @options:.*$/m, "");
const fn = new (Object.getPrototypeOf(async function(){}).constructor)("ARGS","tools",src);
const ARGS = JSON.parse(readFileSync(${JSON.stringify(argsFile)}, "utf8"));
const tools = { ctx_execute: ({ code, timeoutMs }) => new Promise((resolve, reject) => {
  exec(code, { timeout: timeoutMs ?? 60000, env: process.env }, (err, stdout, stderr) => {
    if (err && !stdout) reject(new Error(String(stderr || err).slice(0, 300)));
    else resolve(String(stdout) + (err ? " [exit " + err.code + "]" : ""));
  });
})};
console.log(JSON.stringify(await fn(ARGS, tools), null, 1));`;
const w = await shell(`cat > ${RUNNER} <<'VTEOF'\n${driver}\nVTEOF\necho WROTE`, 10000);
if (!/WROTE/.test(String(w))) return `verify_twice_run: driver write failed: ${String(w).slice(0, 200)}`;
await shell(`printf '%s' ${JSON.stringify(JSON.stringify({ path: p, firstVerdict: ARGS.firstVerdict, runCommands: ARGS.runCommands }))} > ${argsFile}`, 5000);
await shell(`nohup bash -c 'node ${RUNNER} > ${out} 2>&1; echo EXIT=$? >> ${out}; echo DONE > ${marker}' >/dev/null 2>&1 & echo LAUNCHED`, 10000);
await shell(`printf '%s' ${JSON.stringify(JSON.stringify({ ts: new Date().toISOString(), marker, out, path: p }))} > ${STATE}`, 5000);
return { launched: true, marker, out, note: "END THE TURN now; poll with { poll: true } in a later turn (each poll ≤100s, P3.5-compliant)" };
