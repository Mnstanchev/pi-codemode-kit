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

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const FLASH = arg("--flash", "deepseek/deepseek-v4.1-flash-1214"), PRIME = arg("--prime", "anthropic/claude-opus-5.6");
const PRIME_TIMEOUT_MS = parseInt(arg("--prime-timeout", "480"), 10) * 1000;
const K = parseInt(arg("--k", "8"), 10);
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
  },
  {
    "id": "json-patch-apply",
    "brief": "Implement apply(doc, patch): apply an RFC 6902 JSON Patch and return the resulting document. patch is an array of operation objects applied in order; each has a 'path' JSON Pointer string (e.g. '/a/0/b'; tokens decode '~1' to '/' and '~0' to '~') and op is one of add, remove, replace, move, copy, test (move/copy also have 'from'; add/replace/test also have 'value'). Object keys are added or replaced. For arrays, add INSERTS before the index (the index equal to the length appends; the token '-' appends), remove deletes and shifts, replace replaces; an index out of range or with a leading zero like '01' is invalid. Any invalid or failed operation must throw an Error and leave the input document unchanged: add to a missing parent, remove/replace a missing target, test when the value is not deeply equal (JSON structural equality), or an unknown op. move removes from 'from' then adds at 'path' (moving /a/0 to /a/2 on [1,2,3] gives [2,3,1]); copy deep-clones. Never mutate the input doc; return a new document.",
    "src": "// BUGGY STUB\nfunction apply(doc, patch) {\n  for (const op of patch) {\n    if (op.op === 'add') doc[op.path.slice(1)] = op.value;\n  }\n  return doc;\n}\nmodule.exports = apply;\n",
    "tests": "const f = require('./src.js');\nconst a = require('assert');\nconst clone = (x) => JSON.parse(JSON.stringify(x));\na.deepStrictEqual(f({ a: 1 }, [{ op: 'add', path: '/b', value: 2 }]), { a: 1, b: 2 });\na.deepStrictEqual(f({ a: 1, b: 2 }, [{ op: 'remove', path: '/b' }]), { a: 1 });\na.deepStrictEqual(f({ a: 1 }, [{ op: 'replace', path: '/a', value: 9 }]), { a: 9 });\na.deepStrictEqual(f({ a: [1, 2, 3] }, [{ op: 'add', path: '/a/1', value: 9 }]), { a: [1, 9, 2, 3] });\na.deepStrictEqual(f({ a: [1, 2, 3] }, [{ op: 'add', path: '/a/-', value: 4 }]), { a: [1, 2, 3, 4] });\na.deepStrictEqual(f({ a: [1, 2, 3] }, [{ op: 'remove', path: '/a/1' }]), { a: [1, 3] });\na.deepStrictEqual(f({ a: 1 }, [{ op: 'test', path: '/a', value: 1 }]), { a: 1 });\na.throws(() => f({ a: 1 }, [{ op: 'test', path: '/a', value: 2 }]));\na.deepStrictEqual(f({ a: { b: 1 }, c: null }, [{ op: 'move', from: '/a/b', path: '/c' }]), { a: {}, c: 1 });\na.deepStrictEqual(f({ a: [1, 2, 3] }, [{ op: 'move', from: '/a/0', path: '/a/2' }]), { a: [2, 3, 1] });\nconst doc = { a: { x: 1 } };\nconst copied = f(doc, [{ op: 'copy', from: '/a', path: '/b' }]);\na.deepStrictEqual(copied, { a: { x: 1 }, b: { x: 1 } });\na.notStrictEqual(copied.a, copied.b);\na.deepStrictEqual(doc, { a: { x: 1 } });\na.throws(() => f({ a: 1 }, [{ op: 'remove', path: '/zz' }]));\na.throws(() => f({}, [{ op: 'add', path: '/x/y', value: 1 }]));\na.throws(() => f({ a: [1, 2] }, [{ op: 'add', path: '/a/01', value: 1 }]));\na.throws(() => f({ a: 1 }, [{ op: 'bogus', path: '/a' }]));\nconst d2 = { a: { b: 1 } };\na.throws(() => f(d2, [{ op: 'add', path: '/c', value: 2 }, { op: 'remove', path: '/nope' }]));\na.deepStrictEqual(d2, { a: { b: 1 } });\na.deepStrictEqual(f({ a: 1 }, [{ op: 'add', path: '/b', value: 2 }, { op: 'replace', path: '/b', value: 3 }]), { a: 1, b: 3 });\na.deepStrictEqual(f({ a: [1, 2, 3] }, [{ op: 'remove', path: '/a/0' }, { op: 'add', path: '/a/0', value: 9 }]), { a: [9, 2, 3] });\nconsole.log('ALL PASS');\n"
  },
  {
    "id": "utf8-decode",
    "brief": "Implement decodeUtf8(bytes): decode an array of byte values (integers 0-255) as UTF-8 and return the JavaScript string. Handle complete 1-, 2-, 3- and 4-byte sequences, including 4-byte sequences that form surrogate pairs (U+1F600). Throw an Error for invalid input: a value outside 0-255 or non-integer, a lone continuation byte, a truncated sequence, an overlong encoding, a UTF-16 surrogate code point (U+D800..U+DFFF) and a code point above U+10FFFF. The empty array returns ''.",
    "src": "// BUGGY STUB\nfunction decodeUtf8(bytes) {\n  return String.fromCharCode.apply(null, bytes);\n}\nmodule.exports = decodeUtf8;\n",
    "tests": "const f = require('./src.js');\nconst assert = require('assert');\nassert.strictEqual(f([]), '');\nassert.strictEqual(f([0x41, 0x42]), 'AB');\nassert.strictEqual(f([0xC3, 0xA9]), '\\u00e9');\nassert.strictEqual(f([0xE2, 0x82, 0xAC]), '\\u20ac');\nassert.strictEqual(f([0xF0, 0x9F, 0x98, 0x80]), '\\u{1F600}');\nassert.strictEqual(f([0x61, 0xC3, 0xA9, 0xF0, 0x9F, 0x98, 0x80]), 'a\\u00e9\\u{1F600}');\nassert.strictEqual(f([0xE4, 0xB8, 0xAD]), '\\u4e2d');\nassert.throws(() => f([0x80]));\nassert.throws(() => f([0xC3]));\nassert.throws(() => f([0xC0, 0x80]));\nassert.throws(() => f([0xE0, 0x80, 0x80]));\nassert.throws(() => f([0xED, 0xA0, 0x80]));\nassert.throws(() => f([0xF4, 0x90, 0x80, 0x80]));\nassert.throws(() => f([0xFF]));\nassert.throws(() => f([0x100]));\nassert.throws(() => f([0xC3, 0x28]));\nconsole.log('ALL PASS');\n"
  },
  {
    "id": "glob-match",
    "brief": "Implement globMatch(path, pattern): match a slash-separated path like 'src/lib/util.js' against a glob pattern and return a boolean. '*' matches any run of characters EXCEPT '/'; '?' matches exactly one character except '/'; a path segment that is exactly '**' matches ZERO OR MORE whole segments (so 'src/**/*.js' matches 'src/a.js' and 'src/lib/x.js', 'a/**' matches 'a' and 'a/b', and '**/c' matches both 'c' and 'x/y/c'); any other segment matches literally. Both path and pattern have no leading or trailing slashes and are non-empty. The ENTIRE path must match.",
    "src": "// BUGGY STUB\nfunction globMatch(path, pattern) {\n  return path === pattern;\n}\nmodule.exports = globMatch;\n",
    "tests": "const f = require('./src.js');\nconst assert = require('assert');\nassert.strictEqual(f('src/a.js', 'src/*.js'), true);\nassert.strictEqual(f('src/lib/x.js', 'src/*.js'), false);\nassert.strictEqual(f('src/lib/x.js', 'src/**/*.js'), true);\nassert.strictEqual(f('src/a.js', 'src/**/*.js'), true);\nassert.strictEqual(f('a/b/c', '**/c'), true);\nassert.strictEqual(f('c', '**/c'), true);\nassert.strictEqual(f('a/b/c', '**'), true);\nassert.strictEqual(f('a/b', 'a/**'), true);\nassert.strictEqual(f('a', 'a/**'), true);\nassert.strictEqual(f('a.txt', '**/*.js'), false);\nassert.strictEqual(f('a/bb.js', 'a/?.js'), false);\nassert.strictEqual(f('a/b.js', 'a/?.js'), true);\nassert.strictEqual(f('docs/a/b', 'docs/*/*'), true);\nassert.strictEqual(f('docs/a', 'docs/*/*'), false);\nassert.strictEqual(f('x', '**/x'), true);\nassert.strictEqual(f('src/a/b/c.js', 'src/**/c.js'), true);\nassert.strictEqual(f('src/c.js', 'src/**/c.js'), true);\nassert.strictEqual(f('src/a/b/c.js', 'src/**/*.js'), true);\nconsole.log('ALL PASS');\n"
  },
  {
    "id": "split-bill-cents",
    "brief": "Implement splitBill(totalCents, weights): split an integer total of cents proportionally to integer weights. totalCents must be an integer >= 0 and weights must be an array of integers >= 0 with a positive sum; otherwise throw an Error. If weights is empty, return []. Each share is first assigned floor(totalCents * w / sumWeights). The cents left over after the floors are handed out one each to the entries with the largest fractional remainder of totalCents * w / sumWeights; ties go to the LOWER index. Return an array of integers that sums exactly to totalCents. Do not mutate the weights array. Zero weights always receive 0.",
    "src": "// BUGGY STUB\nfunction splitBill(totalCents, weights) {\n  const sum = weights.reduce((a, b) => a + b, 0);\n  return weights.map((w) => Math.floor(totalCents * w / sum));\n}\nmodule.exports = splitBill;\n",
    "tests": "const f = require('./src.js');\nconst assert = require('assert');\nassert.deepStrictEqual(f(100, [1, 1, 1]), [34, 33, 33]);\nassert.deepStrictEqual(f(5, [1, 1]), [3, 2]);\nassert.deepStrictEqual(f(7, [3, 1]), [5, 2]);\nassert.deepStrictEqual(f(101, [1, 2, 0]), [34, 67, 0]);\nassert.deepStrictEqual(f(3, [1, 1, 1]), [1, 1, 1]);\nassert.deepStrictEqual(f(10, [0, 0, 1]), [0, 0, 10]);\nassert.deepStrictEqual(f(0, [1, 2]), [0, 0]);\nassert.deepStrictEqual(f(10, []), []);\nassert.deepStrictEqual(f(1, [1, 1, 1, 1]), [1, 0, 0, 0]);\nconst w = [1, 2]; f(9, w); assert.deepStrictEqual(w, [1, 2]);\nassert.throws(() => f(10, [0, 0]));\nassert.throws(() => f(10, [-1, 2]));\nassert.throws(() => f(-5, [1]));\nassert.throws(() => f(10.5, [1]));\nconsole.log('ALL PASS');\n"
  }
];

const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const run = (cmd, t) => cp.execSync(cmd, { timeout: t, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const taskDir = (id) => path.join(STATE_DIR, id);

// ---------- headless model call → extracted JS ----------
// Eval calls run in an empty agent dir (no harness prompt/skills/extensions):
// isolates the model+verify variable and keeps per-call token cost tiny.
const EVAL_AGENT = path.join(STATE_DIR, ".eval-agent");
function ensureEvalAgent() {
  fs.mkdirSync(EVAL_AGENT, { recursive: true });
  for (const f of ["auth.json", "models.json"]) {  // credentials + model caps from the harness dir
    const dst = path.join(EVAL_AGENT, f), src = path.join(HOME, ".pi/agent", f);
    try { if (!fs.existsSync(dst) && fs.existsSync(src)) fs.symlinkSync(src, dst); } catch {}
  }
  return EVAL_AGENT;
}
function ask(model, prompt, timeout) {
  const args = ["-k", "5", String(Math.floor(timeout / 1000)),
    "pi", "--agent-dir", ensureEvalAgent(), "--no-session", "--no-tools", "--no-skills", "--no-mcp", "--no-extensions",
    "--model", model, "--print", prompt];
  let out = "";
  try {
    out = cp.execFileSync("timeout", args, { timeout: timeout + 15000, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, cwd: os.tmpdir(), stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    const msg = String((e.stderr || "") + " " + (e.message || "")).replace(/\s+/g, " ").slice(0, 300);
    console.error("ask(" + model + ") failed: " + msg);
    return null;
  }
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
  let src = ask(model, SOLVE(brief), model === PRIME ? PRIME_TIMEOUT_MS : 120000);
  if (!src) return false;
  fs.writeFileSync(path.join(dir, "src.js"), src + "\n");
  if (check(dir)) return true;
  if (!fixRound) return false;
  // evidence-driven fix round: feed the real failure output back
  let fails = "";
  try { run(`cd ${shq(dir)} && node test.js`, 20000); } catch (e) { fails = String(e.stderr || e.stdout || e).slice(0, 1200); }
  src = ask(model, `Your previous src.js for this task FAILED its test. Real failure output:\n${fails}\nTask: ${fixRound}\nInterface contract: the file must end with \`module.exports = <theFunctionName>;\` — export the function DIRECTLY, never as \`{ name }\`.\nReply with ONLY the complete corrected src.js, inside a single \`\`\` fence. No prose.`, model === PRIME ? PRIME_TIMEOUT_MS : 120000);
  if (!src) return false;
  fs.writeFileSync(path.join(dir, "src.js"), src + "\n");
  return check(dir);
}

// ---------- setup: fresh copies, assert pristine-FAILS -----------------------
if (FRESH) fs.rmSync(STATE_DIR, { recursive: true, force: true });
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
