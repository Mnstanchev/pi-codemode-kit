#!/usr/bin/env node
// gap_closure.js — metric #10 baseline (P0.7, RoboVerify #82): grounded
// verify-twice closes ≥80% of the flash→frontier gap on our task mix.
//
// Design: K small real coding tasks, each with a pristine-FAILING acceptance
// check (node test.js, exit 0 = solved). Three arms per task:
//   flash alone      p_f  — one flash attempt, no verification
//   flash + verify   p_v  — grounded verify: acceptance check runs for real;
//                           on FAIL, one evidence-driven fix round (verify-twice
//                           v2's core: computed evidence, not explanations)
//   frontier alone   p_s  — prime model, same protocol as flash alone
// closure = (p_v − p_f) / (p_s − p_f). Resumable per task+arm via a state file.
//
// Usage: node gap_closure.js [--k 4] [--flash <model>] [--prime <model>] [--fresh]
// Writes one row per run to ~/.pi/agent/evals/gap-closure-runs.jsonl.
const fs = require("fs"), path = require("path"), cp = require("child_process");
const HOME = process.env.HOME;
const RUNS = path.join(HOME, ".pi/agent/evals/gap-closure-runs.jsonl");
const STATE_DIR = path.join(HOME, ".pi/agent/evals/gap-closure-state");
const FLASH = "deepseek/deepseek-v4.1-flash-1214", PRIME = "prime";
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const K = parseInt(arg("--k", "4"), 10);
const FRESH = process.argv.includes("--fresh");

// ---------- task set: pristine must FAIL (asserted at setup) -----------------
const TASKS = [
  { id: "rle-decode-escapes", brief: "Implement decode(s): run-length decoding where a digit N after a character means 'repeat that character N times' (a2 → 'aa', b → 'b'). A backslash escapes the next character, removing its special meaning (decode('a2\\\\*b') === 'aa*b'; the escaped '*' is literal and not repeated). decode('\\\\\\\\') === '\\\\' (escaped backslash). Non-escaped digits after a char are its count; multi-digit counts possible (a12 → 12 a's).",
    src: "// BUGGY STUB — implement per task.md\nfunction decode(s) {\n  return s.replace(/(.)\\\d+/g, (m, c, n) => c.repeat(parseInt(n, 10)));\n}\nmodule.exports = decode;\n",
    tests: "const decode = require('./src.js');\nconst assert = require('assert');\nassert.strictEqual(decode('a2b'), 'aab');\nassert.strictEqual(decode('a12'), 'a'.repeat(12));\nassert.strictEqual(decode('a2\\\\*b'), 'aa*b');\nassert.strictEqual(decode('\\\\\\\\'), '\\\\');\nassert.strictEqual(decode('x3\\\\2y'), 'xxx2y');\nassert.strictEqual(decode(''), '');\nassert.strictEqual(decode('abc'), 'abc');\nconsole.log('ALL PASS');\n" },
  { id: "lru-cache", brief: "Implement an LRUCache class with constructor(capacity), get(key) and put(key, value). get returns undefined for missing keys and counts as a use; put counts as a use. When capacity is exceeded, evict the LEAST recently used key. put on an existing key updates value AND recency. get on an existing key refreshes recency.",
    src: "// BUGGY STUB — implement per task.md\nclass LRUCache {\n  constructor(capacity) { this.cap = capacity; this.m = new Map(); }\n  get(key) { return this.m.get(key); }\n  put(key, value) {\n    this.m.set(key, value);\n    if (this.m.size > this.cap) this.m.delete(this.m.keys().next().value);\n  }\n}\nmodule.exports = LRUCache;\n",
    tests: "const LRUCache = require('./src.js');\nconst assert = require('assert');\nconst c = new LRUCache(2);\nc.put(1, 'a'); c.put(2, 'b');\nassert.strictEqual(c.get(1), 'a');\nc.put(3, 'c'); // evicts 2 (1 was refreshed)\nassert.strictEqual(c.get(2), undefined);\nassert.strictEqual(c.get(1), 'a');\nassert.strictEqual(c.get(3), 'c');\nconst d = new LRUCache(1);\nd.put('x', 1); d.put('x', 2); // update must not evict itself\nassert.strictEqual(d.get('x'), 2);\nd.put('y', 3);\nassert.strictEqual(d.get('x'), undefined);\nconsole.log('ALL PASS');\n" },
  { id: "word-wrap-greedy", brief: "Implement wrap(text, width): greedy word wrapping. Words are split on single spaces; break only at spaces; each output line is at most width chars; a word longer than width sits alone on its own line (never truncated). No trailing spaces on any line. Collapse is NOT needed: input has single spaces only.",
    src: "// BUGGY STUB — implement per task.md\nfunction wrap(text, width) {\n  return text.match(new RegExp('.{1,' + width + '}', 'g')).join('\\n');\n}\nmodule.exports = wrap;\n",
    tests: "const wrap = require('./src.js');\nconst assert = require('assert');\nassert.strictEqual(wrap('hello world foo', 11), 'hello world\\nfoo');\nassert.strictEqual(wrap('a bb ccc', 3), 'a\\nbb\\nccc');\nassert.strictEqual(wrap('supercalifragilistic', 5), 'supercalifragilistic');\nassert.strictEqual(wrap('ab cd', 2), 'ab\\ncd');\nassert.strictEqual(wrap('one two three four', 9), 'one two\\nthree\\nfour');\nassert.strictEqual(wrap('x', 10), 'x');\nconsole.log('ALL PASS');\n" },
  { id: "merge-intervals-edge", brief: "Implement merge(ivs): merge overlapping intervals. Each interval is [start, end] with start <= end. Rule: [1,2] and [2,3] DO merge (touching counts as overlapping) into [1,3]; [1,2] and [3,4] stay separate. Input may be unsorted; output must be sorted by start. Input arrays must not be mutated.",
    src: "// BUGGY STUB — implement per task.md\nfunction merge(ivs) {\n  const s = [...ivs].sort((a, b) => a[0] - b[0]);\n  const out = [s[0]];\n  for (const [a, b] of s.slice(1)) {\n    const last = out[out.length - 1];\n    if (a < last[1]) last[1] = Math.max(last[1], b);\n    else out.push([a, b]);\n  }\n  return out;\n}\nmodule.exports = merge;\n",
    tests: "const merge = require('./src.js');\nconst assert = require('assert');\nassert.deepStrictEqual(merge([[1, 2], [2, 3]]), [[1, 3]]);\nassert.deepStrictEqual(merge([[1, 2], [3, 4]]), [[1, 2], [3, 4]]);\nassert.deepStrictEqual(merge([[5, 6], [1, 3], [2, 4]]), [[1, 4], [5, 6]]);\nassert.deepStrictEqual(merge([[1, 10], [2, 3]]), [[1, 10]]);\nassert.deepStrictEqual(merge([]), []);\nconst input = [[3, 5], [1, 2]];\nmerge(input);\nassert.deepStrictEqual(input, [[3, 5], [1, 2]], 'must not mutate input');\nconsole.log('ALL PASS');\n" },
];

const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const run = (cmd, t) => cp.execSync(cmd, { timeout: t, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const taskDir = (id) => path.join(STATE_DIR, id);

// ---------- headless model call → extracted JS ----------
function ask(model, prompt, timeout) {
  const out = cp.execSync(`timeout ${Math.floor(timeout / 1000)} pi --model ${model} --print ${shq(prompt)} </dev/null 2>/dev/null || true`,
    { timeout: timeout + 15000, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  const text = String(out);
  const fence = /```(?:js|javascript)?\n([\s\S]*?)```/.exec(text);
  const code = fence ? fence[1] : text;
  return /module\.exports|function /.test(code) ? code.trim() : null;
}

const SOLVE = (b) => `You are fixing one small Node.js module. Task: ${b}\n` +
  "Interface contract (exact): the file must end with `module.exports = <theFunctionName>;` — export the function DIRECTLY, never as `{ name }`. The test does `const fn = require('./src.js')` and calls fn directly.\n" +
  "Reply with ONLY the complete corrected src.js file content (CommonJS), inside a single ``` fence. No prose.";

function check(dir) { // the grounded acceptance check — computed evidence, exit 0 = pass
  try { run(`cd ${shq(dir)} && node test.js`, 20000); return true; } catch { return false; }
}

// ---------- arms ----------
function solveOnce(model, dir, brief, fixRound) {
  let src = ask(model, SOLVE(brief), model === PRIME ? 240000 : 120000);
  if (!src) return false;
  fs.writeFileSync(path.join(dir, "src.js"), src + "\n");
  if (check(dir)) return true;
  if (!fixRound) return false;
  // evidence-driven fix round: feed the real failure output back
  let fails = "";
  try { run(`cd ${shq(dir)} && node test.js`, 20000); } catch (e) { fails = String(e.stderr || e.stdout || e).slice(0, 1200); }
  src = ask(model, `Your previous src.js for this task FAILED its test. Real failure output:\n${fails}\nTask: ${fixRound}\nInterface contract: the file must end with \`module.exports = <theFunctionName>;\` — export the function DIRECTLY, never as \`{ name }\`.\nReply with ONLY the complete corrected src.js, inside a single \`\`\` fence. No prose.`, model === PRIME ? 240000 : 120000);
  if (!src) return false;
  fs.writeFileSync(path.join(dir, "src.js"), src + "\n");
  return check(dir);
}

// ---------- setup: fresh copies, assert pristine-FAILS -----------------------
fs.rmSync(STATE_DIR, { recursive: true, force: true });
fs.mkdirSync(STATE_DIR, { recursive: true });
const active = [];
for (const t of TASKS.slice(0, K)) {
  const d = taskDir(t.id);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "src.js"), t.src);
  fs.writeFileSync(path.join(d, "test.js"), t.tests);
  fs.writeFileSync(path.join(d, "task.md"), t.brief + "\n");
  if (check(d)) { console.error(`SKIP ${t.id}: pristine source already passes — task invalid`); continue; }
  active.push(t);
}
if (FRESH) fs.rmSync(path.join(STATE_DIR, "progress.json"), { force: true });
const progFile = path.join(STATE_DIR, "progress.json");
const prog = fs.existsSync(progFile) ? JSON.parse(fs.readFileSync(progFile, "utf8")) : {};
const arm = async (id, name, fn) => {
  const key = `${id}:${name}`;
  if (prog[key] !== undefined) return prog[key];
  const ok = fn();
  prog[key] = ok; fs.writeFileSync(progFile, JSON.stringify(prog));
  return ok;
};

(async () => {
  const pf = [], pv = [], ps = [];
  for (const t of active) {
    // reset src between arms so each starts pristine
    const reset = () => fs.writeFileSync(path.join(taskDir(t.id), "src.js"), t.src);
    reset(); pf.push(await arm(t.id, "flash", () => solveOnce(FLASH, taskDir(t.id), t.brief, false)));
    reset(); pv.push(await arm(t.id, "flash+verify", () => solveOnce(FLASH, taskDir(t.id), t.brief, t.brief)));
    reset(); ps.push(await arm(t.id, "prime", () => solveOnce(PRIME, taskDir(t.id), t.brief, false)));
  }
  const rate = (a) => (a.length ? a.filter(Boolean).length / a.length : 0);
  const [rf, rv, rs] = [rate(pf), rate(pv), rate(ps)];
  const denom = rs - rf;
  // no gap (rf == rs): nothing to close — INDETERMINATE, never a fake PASS
  const closure = denom > 0 ? (rv - rf) / denom : null;
  const row = {
    ts: new Date().toISOString(), k: active.length, models: { flash: FLASH, prime: PRIME },
    perTask: Object.fromEntries(active.map((t, i) => [t.id, { flash: pf[i], flashVerify: pv[i], prime: ps[i] }])),
    flashRate: Number(rf.toFixed(2)), flashVerifyRate: Number(rv.toFixed(2)), primeRate: Number(rs.toFixed(2)),
    closure: closure === null ? null : Number(closure.toFixed(2)),
    verdict: closure === null ? "INDETERMINATE (degenerate gap)" : closure >= 0.8 ? "PASS" : "BELOW KPI",
  };
  fs.appendFileSync(RUNS, JSON.stringify(row) + "\n");
  console.log(JSON.stringify(row, null, 2));
})().catch((e) => { console.error("FATAL", e.message); process.exit(1); });
