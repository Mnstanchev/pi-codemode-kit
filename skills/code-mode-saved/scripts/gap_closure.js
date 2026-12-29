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
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const HOME = process.env.HOME;
const RUNS = path.join(HOME, ".pi/agent/evals/gap-closure-runs.jsonl");
const STATE_DIR = path.join(HOME, ".pi/agent/evals/gap-closure-state");
const FLASH = "deepseek/deepseek-v4.1-flash-1214", PRIME = "prime";
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const K = parseInt(arg("--k", "4"), 10);
const FRESH = process.argv.includes("--fresh");

// ---------- task set: pristine must FAIL (asserted at setup) -----------------
const TASKS = [
  {
    "id": "word-wrap-greedy",
    "brief": "Implement wrap(text, width): greedy word wrapping. Words are split on single spaces; break only at spaces; each output line is at most width chars; a word longer than width sits alone on its own line (never truncated). No trailing spaces on any line. Collapse is NOT needed: input has single spaces only.",
    "src": "// BUGGY STUB — implement per task.md\nfunction wrap(text, width) {\n  return text.match(new RegExp('.{1,' + width + '}', 'g')).join('\\n');\n}\nmodule.exports = wrap;\n",
    "tests": "const wrap = require('./src.js');\nconst assert = require('assert');\nassert.strictEqual(wrap('hello world foo', 11), 'hello world\\nfoo');\nassert.strictEqual(wrap('a bb ccc', 3), 'a\\nbb\\nccc');\nassert.strictEqual(wrap('supercalifragilistic', 5), 'supercalifragilistic');\nassert.strictEqual(wrap('ab cd', 2), 'ab\\ncd');\nassert.strictEqual(wrap('one two three four', 9), 'one two\\nthree\\nfour');\nassert.strictEqual(wrap('x', 10), 'x');\nconsole.log('ALL PASS');\n"
  },
  {
    "id": "json-parse-scratch",
    "brief": "Implement parseJson(text): a strict JSON parser written from scratch (do NOT call JSON.parse). It returns the parsed JavaScript value. Support objects, arrays, strings with escapes (\\\" \\\\ \\/ \\b \\f \\n \\r \\t and \\uXXXX including surrogate pairs), numbers per the JSON grammar (optional minus, integer, optional fraction and exponent; no leading zeros like 01, no leading plus, no NaN/Infinity), true, false, null, and whitespace (space, tab, newline, carriage return) between tokens. Duplicate object keys: the last value wins. Throw an Error on any syntax error: trailing commas, single quotes, unquoted keys, comments, unterminated strings/arrays/objects, invalid escapes, invalid numbers, a lone/unpaired surrogate escape, control characters inside strings, empty input, and any trailing non-whitespace after the root value. Throw when text is not a string.",
    "src": "// BUGGY STUB\nfunction parseJson(text) {\n  return JSON.parse(text.replace(/'/g, '\"'));\n}\nmodule.exports = parseJson;\n",
    "tests": "const f = require('./src.js');\nconst assert = require('assert');\nassert.deepStrictEqual(f('{\"a\":1,\"b\":[true,false,null],\"c\":\"hi\"}'), { a: 1, b: [true, false, null], c: 'hi' });\nassert.deepStrictEqual(f('[]'), []);\nassert.deepStrictEqual(f('{}'), {});\nassert.strictEqual(f(' \"x\\\\ny\\\\u0041\" '), 'x\\nyA');\nassert.strictEqual(f('\"\\\\ud83d\\\\ude00\"'), '\\u{1F600}');\nassert.strictEqual(f('0'), 0);\nassert.strictEqual(f('1e3'), 1000);\nassert.strictEqual(f('1.5e-2'), 0.015);\nassert.strictEqual(f('-12.3'), -12.3);\nassert.deepStrictEqual(f(' \\t\\n\\r[1] '), [1]);\nassert.deepStrictEqual(f('{\"a\":1,\"a\":2}'), { a: 2 });\nassert.deepStrictEqual(f('{\"k\":\"v\\\\/w\"}'), { k: 'v/w' });\nassert.throws(() => f('{a:1}'));\nassert.throws(() => f('[1,]'));\nassert.throws(() => f('{\"a\":1,}'));\nassert.throws(() => f(\"'x'\"));\nassert.throws(() => f('01'));\nassert.throws(() => f('+1'));\nassert.throws(() => f('NaN'));\nassert.throws(() => f('\"unterminated'));\nassert.throws(() => f('{\"a\":}'));\nassert.throws(() => f('[1 2]'));\nassert.throws(() => f('tru'));\nassert.throws(() => f('\"\\\\x\"'));\nassert.throws(() => f('1 2'));\nassert.throws(() => f(''));\nassert.throws(() => f('{\"a\":1}}'));\nassert.throws(() => f('\"a\\nb\"'));\nassert.throws(() => f('\"\\\\ud83d\"'));\nassert.throws(() => f(null));\nconsole.log('ALL PASS');\n"
  },
  {
    "id": "mini-regex-fullmatch",
    "brief": "Implement reMatch(pattern, text): return true when the ENTIRE text matches the pattern. Pattern syntax: a literal character matches itself; '.' matches any single character; character classes match one character: [abc], ranges like [a-z], and negated [^abc] or [^a-z]; a quantifier may follow any single character, '.' or class: '*' means zero or more, '+' one or more, '?' zero or one. There are no groups, alternation, anchors or escapes, and patterns are well-formed. Matching is full (from start to end of text) and must handle backtracking correctly: 'a*a' matches 'aaa', '.*x.*' matches 'abxcd'.",
    "src": "// BUGGY STUB\nfunction reMatch(pattern, text) {\n  return text.startsWith(pattern);\n}\nmodule.exports = reMatch;\n",
    "tests": "const f = require('./src.js');\nconst assert = require('assert');\nassert.strictEqual(f('a.c', 'abc'), true);\nassert.strictEqual(f('[a-c]+', 'abc'), true);\nassert.strictEqual(f('[^x]+', 'abc'), true);\nassert.strictEqual(f('a*a', 'aaa'), true);\nassert.strictEqual(f('a+', 'aaa'), true);\nassert.strictEqual(f('a?b', 'ab'), true);\nassert.strictEqual(f('a?b', 'b'), true);\nassert.strictEqual(f('a?b', 'abc'), false);\nassert.strictEqual(f('a*', ''), true);\nassert.strictEqual(f('', ''), true);\nassert.strictEqual(f('', 'abc'), false);\nassert.strictEqual(f('[a-z][0-9]', 'a1'), true);\nassert.strictEqual(f('[a-z][0-9]', 'A1'), false);\nassert.strictEqual(f('.*x.*', 'abxcd'), true);\nassert.strictEqual(f('.*x.*', 'abcd'), false);\nassert.strictEqual(f('a*b', 'aaab'), true);\nassert.strictEqual(f('aab', 'aab'), true);\nassert.strictEqual(f('[^a]+', 'aaa'), false);\nassert.strictEqual(f('a.c', 'ac'), false);\nconsole.log('ALL PASS');\n"
  },
  {
    "id": "csv-multiline-records",
    "brief": "Implement parseCsv(text): parse comma-separated records separated by newlines, returning an array of records (each an array of string fields). Line breaks are \\n or \\r\\n (a \\r\\n counts as one break). Fields: a quoted field starts with a double-quote at the start of a field and may contain commas, line breaks and doubled double-quotes (\"\") which mean one literal double-quote; it ends at the closing quote. Unquoted fields run to the next comma or line break and are never trimmed. Empty fields are allowed. A line break at the very end of the input does NOT create an extra empty record, but a blank line in the middle creates a record with one empty field (['']). Empty input returns []. An unterminated quoted field must throw an Error.",
    "src": "// BUGGY STUB\nfunction parseCsv(text) {\n  return text.split('\\n').map((l) => l.split(','));\n}\nmodule.exports = parseCsv;\n",
    "tests": "const f = require('./src.js');\nconst assert = require('assert');\nassert.deepStrictEqual(f('a,b\\nc,d'), [['a', 'b'], ['c', 'd']]);\nassert.deepStrictEqual(f('a,b\\r\\nc,d'), [['a', 'b'], ['c', 'd']]);\nassert.deepStrictEqual(f(''), []);\nassert.deepStrictEqual(f('a,'), [['a', '']]);\nassert.deepStrictEqual(f('a\\n'), [['a']]);\nassert.deepStrictEqual(f('a\\n\\nb'), [['a'], [''], ['b']]);\nassert.deepStrictEqual(f('\"a,b\",c'), [['a,b', 'c']]);\nassert.deepStrictEqual(f('\"a\\nb\",c'), [['a\\nb', 'c']]);\nassert.deepStrictEqual(f('\"say \"\"hi\"\"\",x'), [['say \"hi\"', 'x']]);\nassert.deepStrictEqual(f('a,\"\", b'), [['a', '', ' b']]);\nassert.deepStrictEqual(f('a\\nb,c'), [['a'], ['b', 'c']]);\nassert.deepStrictEqual(f(',,,'), [['', '', '', '']]);\nassert.throws(() => f('\"abc'));\nconsole.log('ALL PASS');\n"
  }
];

const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const run = (cmd, t) => cp.execSync(cmd, { timeout: t, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const taskDir = (id) => path.join(STATE_DIR, id);

// ---------- headless model call → extracted JS ----------
function ask(model, prompt, timeout) {
  const out = cp.execSync(`timeout ${Math.floor(timeout / 1000)} pi --model ${model} --print ${shq(prompt)} </dev/null 2>/dev/null || true`,
    { timeout: timeout + 15000, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, cwd: os.tmpdir() });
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
