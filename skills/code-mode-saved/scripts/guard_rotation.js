// @options: {"timeout_ms": 60000}
// @description P4 guard rotation (PLAN row 1.2): rotates the steering salience
// of hint/guard files on a 30d cycle — which hint files are surfaced first vs
// benched. Deterministic round-robin: every rotation shifts each hint file one
// position; surfaced = first half. Appends a log row to
// ~/.pi/agent/evals/guard-rotation.jsonl (rotatedIn/rotatedOut/ts/reason) and
// records state in ~/.pi/agent/cadence/guard-rotation.json (monthly cadence).
// NEVER touches the frozen monitor: b1affecb7b9fe6ec (frozen-monitor.json +
// the MARATHON_THRESHOLDS..FLASH_MODEL block in openrouter-workspace-cost.ts)
// stays excluded (R-001/1.1) — the script refuses any path matching EXCLUDED.
// Doctor enforces freshness ≤35d. ARGS: { force?: bool } (rotate now, ignore
// the 30d gate). Force is delivered to the helper via a marker file, keeping
// this script free of Node-only globals (sandbox check).
// @tools: ctx_execute
const shell = (cmd, t) => tools.ctx_execute({ language: "shell", code: cmd, timeoutMs: t ?? 45000, intent: "guard rotation" });

if (ARGS && ARGS.force) await shell("touch /tmp/guard_rotation_force && rm -f /tmp/guard_rotation_summary", 5000);
else await shell("rm -f /tmp/guard_rotation_force /tmp/guard_rotation_summary", 5000);

// Frozen monitor + its protected detector: never candidates for rotation.
const EXCLUDED = ["frozen-monitor", "openrouter-workspace-cost"];

const out = String(await shell([
  "mkdir -p /Users/stanchito/.pi/agent/cadence /Users/stanchito/.pi/agent/evals",
  "cat > /tmp/guard_rotation.mjs <<'GREOF'",
  "import { readFileSync, writeFileSync, appendFileSync, existsSync, readdirSync, mkdirSync } from \"node:fs\";",
  "import { homedir } from \"node:os\";",
  "const join = (...p) => p.join(\"/\");",
  "const home = homedir();",
  "const EXCLUDED = [\"frozen-monitor\", \"openrouter-workspace-cost\"];",
  "const now = new Date();",
  "const ts = now.toISOString();",
  "const hintFiles = (dir) => existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith(\".md\")).map(f => join(dir, f)) : [];",
  "let files = [...hintFiles(join(home, \".pi/agent/hints\")), ...hintFiles(join(home, \".pi/agent/skills/code-mode-saved/hints\"))]",
  "  .filter(p => !EXCLUDED.some(e => p.includes(e)));",
  "const statePath = join(home, \".pi/agent/cadence/guard-rotation.json\");",
  "const logPath = join(home, \".pi/agent/evals/guard-rotation.jsonl\");",
  "let state = null;",
  "if (existsSync(statePath)) { try { state = JSON.parse(readFileSync(statePath, \"utf8\")); } catch { state = null; } }",
  "const last = state && state.ts ? new Date(state.ts).getTime() : 0;",
  "const force = existsSync(\"/tmp/guard_rotation_force\");",
  "if (last && now.getTime() - last < 30 * 864e5 && !force) {",
  "  writeFileSync(\"/tmp/guard_rotation_summary\", JSON.stringify({ fresh: true, lastRotated: state.ts, nextDueDays: Math.ceil(30 - (now.getTime() - last) / 864e5), order: (state.order || []).length }));",
  "} else {",
  "  let order = (state && Array.isArray(state.order)) ? state.order.filter(p => files.includes(p)) : [];",
  "  for (const f of files) if (!order.includes(f)) order.push(f);",
  "  if (!order.length) order = files.slice();",
  "  const baseline = !(state && state.ts);",
  "  order = order.map((_, i, a) => a[(i + 1) % a.length]); // round-robin shift",
  "  const surfacedN = Math.ceil(order.length / 2);",
  "  const surfaced = order.slice(0, surfacedN);",
  "  const benched = order.slice(surfacedN);",
  "  const rotatedIn = baseline ? null : benched[0] || null;",
  "  const rotatedOut = baseline ? null : order[surfacedN - 1] || null;",
  "  mkdirSync(join(home, \".pi/agent/cadence\"), { recursive: true });",
  "  mkdirSync(join(home, \".pi/agent/evals\"), { recursive: true });",
  "  writeFileSync(statePath, JSON.stringify({ check: \"guard-rotation\", ts, order }));",
  "  const row = { ts, cycle: \"monthly\", rotatedIn, rotatedOut, reason: baseline ? \"baseline: first rotation pass\" : \"30d guard salience rotation (row 1.2)\", surfaced, benched, frozenMonitorExcluded: EXCLUDED };",
  "  appendFileSync(logPath, JSON.stringify(row) + \"\\n\");",
  "  writeFileSync(\"/tmp/guard_rotation_summary\", JSON.stringify({ fresh: false, baseline, ts, rotatedIn, rotatedOut, surfacedCount: surfaced.length, benchedCount: benched.length, log: logPath, nextDueDays: 30 }));",
  "}",
  "GREOF",
  "node /tmp/guard_rotation.mjs",
  "rm -f /tmp/guard_rotation.mjs",
  "cat /tmp/guard_rotation_summary",
].join("\n")));

let line = null;
for (const l of out.split("\n")) if (l.trim().startsWith("{")) { try { line = JSON.parse(l.trim()); } catch { /* keep last valid */ } }
if (!line) throw new Error(`guard_rotation: no summary from helper — got: ${out.slice(0, 300)}`);
if (line.fresh) return { rotation: "fresh", lastRotated: line.lastRotated, nextDueDays: line.nextDueDays, orderSize: line.order, frozenMonitor: "untouched (excluded)" };
return {
  rotation: line.baseline ? "baseline recorded" : "rotated",
  rotatedIn: line.rotatedIn, rotatedOut: line.rotatedOut,
  surfaced: line.surfacedCount, benched: line.benchedCount,
  logged: "~/.pi/agent/evals/guard-rotation.jsonl", cadence: "~/.pi/agent/cadence/guard-rotation.json (30d)",
  frozenMonitor: "untouched (excluded)", nextDueDays: 30,
};
