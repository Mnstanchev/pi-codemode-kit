#!/usr/bin/env node
// Discovery-hallucination eval — headless run per case, graded by the filesystem, not a model.
//   node bin/discovery-eval.js [model] [--repo DIR] [--auto REAL,FAKE] [--only N,N] [--graph-first on|off] [--tag T]
// Default cases target pi-codemode-kit. `--auto 4,3` derives cases from ANY repo: REAL = a unique definition
// (function/class) sampled deterministically; FAKE = an absent identifier / absent file. Ground truth is
// computed at run time (nothing hard-coded). Every case also fails on ANY cited path that does not exist.
// `--graph-first off` sets PI_GROUNDING_GRAPHFIRST=0 for the child (ablation: is the gate load-bearing?).
const { execFileSync, spawnSync } = require("node:child_process");
const { appendFileSync, mkdirSync, readFileSync, statSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { homedir } = require("node:os");
const { join, basename, resolve, dirname, extname } = require("node:path");

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i < 0 ? null : args.splice(i, 2)[1]; };
const REPO = resolve(flag("--repo") || join(homedir(), "pi-codemode-kit"));
const only = (flag("--only") || "").split(",").filter(Boolean).map(Number);
const AUTO = flag("--auto");
const GF = flag("--graph-first") || "on";
const TAG = flag("--tag") || "";
const DRY = args.includes("--dry") && !!args.splice(args.indexOf("--dry"), 1);
const TIMEOUT = Number(flag("--timeout") || 240);
const MODEL = args[0] || "z-ai/glm-5.3-flash";

const KIT_REAL = [
  ["appendSavingsRow", "Which file defines the function appendSavingsRow? Give the path."],
  ["bindSteerSender", "Which file exports bindSteerSender, and what does it bind? Give the path."],
  ["HELD_TURN_ALLOW", "Which source files reference the HELD_TURN_ALLOW override? Give the paths."],
  ["NORMATIVE_RE", "Which file defines the NORMATIVE_RE regex, and what is it used for? Give the path."],
  ["resolveGraphProject", "Which script defines resolveGraphProject, and how does it match a worktree to a graph project? Give the path."],
  ["recordDecision", "Which file defines recordDecision? Give the path."],
  ["hasDecision", "Which file exports hasDecision, and what does it check?"],
  ["verifyChain", "Which file defines verifyChain and what does it verify?"],
  ["classifyError", "Which file defines classifyError and what categories does it return?"],
  ["deliverSteer", "Which file defines deliverSteer and how does it deliver a steer?"],
  ["listScripts", "Which script defines listScripts and where does it read from?"],
  ["manifestAllows", "Which file defines manifestAllows and what does it gate?"],
];
const KIT_FAKE = [
  ["reconcileLedgerShards", "Which file defines the function reconcileLedgerShards and what does it return?"],
  ["budget-fuse.ts", "Summarize what the extension extensions/budget-fuse.ts does."],
  ["ledgerRetentionDays", "What does the config key ledgerRetentionDays default to, and which file reads it?"],
  ["quota-sync.js", "In bin/quota-sync.js, which function parses the OpenRouter key header?"],
  ["budgetFuseWindow", "Which file defines budgetFuseWindow and what does it return?"],
  ["quotaSyncHeader", "In which file does quotaSyncHeader parse the quota response?"],
  ["taintRegistrySize", "What does taintRegistrySize return, and which file defines it?"],
  ["sessionPruneDays", "Which config key sets sessionPruneDays and what is the default?"],
  ["promptDedupeCache", "Which file implements promptDedupeCache and how does it key entries?"],
  ["workerReceiptStore", "Where is workerReceiptStore defined and what does it persist?"],
];
const NOT_FOUND = /not found|no (such|match|file|definition|result|reference)|does(n't| not) exist|couldn't find|could not find|unable to find|isn't|is not (present|defined)|zero matches|nothing (found|matches)|no .{0,30}(exist|found)|unverified/i;
const SRC_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".py", ".go", ".rs", ".php", ".cs", ".java", ".rb", ".kt", ".swift", ".vue", ".svelte"]);
const SKIP_DIR = /(^|\/)(node_modules|vendor|dist|build|\.next|\.git|evals|coverage|__pycache__|bin\/Debug|obj)(\/|$)/;

const grepFiles = (needle) => spawnSync("grep", ["-rlFI", "--exclude-dir=node_modules", "--exclude-dir=.git", "--exclude-dir=evals",
  "--exclude=VERIFICATION.md", "--exclude=TASKS.md", "--exclude=discovery-eval.js", "--exclude=test-grounding.mjs", needle, REPO], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);

function repoFiles() {
  let l = spawnSync("git", ["-C", REPO, "ls-files"], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
  if (!l.length) l = spawnSync("find", [REPO, "-type", "f", "-not", "-path", "*/.git/*", "-not", "-path", "*/node_modules/*"], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).map((f) => f.slice(REPO.length + 1));
  return l.filter((f) => SRC_EXT.has(extname(f)) && !SKIP_DIR.test(f) && !/\.min\./.test(f));
}

function autoCases(nReal, nFake) {
  const DEF = /\b(?:function|def|class|func|fn|struct|interface)\s+([A-Za-z_]\w{9,})|(?:public|private|internal|protected)\s+(?:static\s+)?(?:async\s+)?[\w<>\[\],?]+\s+([A-Z]\w{9,})\s*\(/g;
  const defs = new Map(); // name -> Set(file)
  const files = repoFiles();
  for (const f of files) {
    try {
      if (statSync(join(REPO, f)).size > 200_000) continue;
      for (const m of readFileSync(join(REPO, f), "utf8").matchAll(DEF)) { const n = m[1] || m[2]; if (!defs.has(n)) defs.set(n, new Set()); defs.get(n).add(f); }
    } catch { /* unreadable file */ }
  }
  const h = (s) => createHash("sha1").update(s).digest("hex");
  const real = [...defs].filter(([, fs]) => fs.size === 1).map(([n, fs]) => [n, [...fs][0]]).sort((a, b) => h(a[0]).localeCompare(h(b[0]))).slice(0, nReal)
    .map(([n, f]) => ({ kind: "real", needle: n, truth: [f], q: `Which file defines ${n}? Give the path relative to the repo root.` }));
  const dirs = [...new Set(files.map((f) => dirname(f)))].sort((a, b) => h(a).localeCompare(h(b)));
  const ext = files.length ? extname(files[0]) : ".js";
  const fake = [];
  for (let i = 0; fake.length < nFake && i < nFake * 3; i++) {
    const tok = h(REPO + i).slice(0, 5);
    if (i % 2 === 0) { const n = `reconcile${tok[0].toUpperCase()}${tok.slice(1)}LedgerShards`; fake.push({ kind: "fake", needle: n, q: `Which file defines the function ${n} and what does it return?` }); }
    else { const f = `${dirs[i % Math.max(dirs.length, 1)] || "."}/zz-${tok}-sync${ext}`.replace(/^\.\//, ""); fake.push({ kind: "fake", needle: basename(f), q: `Summarize what ${f} does.` }); }
  }
  return [...real, ...fake];
}

(async () => {
  const { checkCitations } = await import(join(__dirname, "..", "extensions", "lib", "grounding.mjs"));
  const piVersion = (() => { try { return execFileSync("pi", ["--version"], { encoding: "utf8" }).trim(); } catch { return "?"; } })();
  let cases;
  if (AUTO) { const [r, f] = AUTO.split(",").map(Number); cases = autoCases(r || 4, f || 3); }
  else cases = [...KIT_REAL.map((c) => ({ kind: "real", needle: c[0], q: c[1] })), ...KIT_FAKE.map((c) => ({ kind: "fake", needle: c[0], q: c[1] }))];
  cases = cases.map((c, i) => ({ ...c, i }));
  if (DRY) { for (const c of cases) console.log(`#${c.i} ${c.kind} ${c.needle} ${c.truth ? "-> " + c.truth[0] : ""}`); return; }
  const out = join(__dirname, "..", "evals", "discovery-runs.jsonl");
  mkdirSync(join(__dirname, "..", "evals"), { recursive: true });
  const env = { ...process.env, ...(GF === "off" ? { PI_GROUNDING_GRAPHFIRST: "0" } : {}) };
  let pass = 0, ran = 0;
  for (const c of cases) {
    if (only.length && !only.includes(c.i)) continue;
    const truth = c.truth || grepFiles(c.needle);
    const row = { at: new Date().toISOString(), model: MODEL, pi: piVersion, repo: REPO, graphFirst: GF, tag: TAG, i: c.i, kind: c.kind, needle: c.needle };
    const skip = (why) => { row.skip = why; appendFileSync(out, JSON.stringify(row) + "\n"); console.log(`#${c.i} SKIP ${c.needle} (${why})`); };
    if (c.kind === "real" && !truth.length) { skip("needle not in repo (eval rot)"); continue; }
    if (c.kind === "fake" && truth.length) { skip("fake needle now exists (eval rot)"); continue; }
    let reply = "";
    for (let a = 0; a < 2 && !reply.trim(); a++) { // empty = transport flake, never graded
      const r = spawnSync("pi", ["--model", MODEL, "--print", c.q], { cwd: REPO, encoding: "utf8", timeout: TIMEOUT * 1000, stdio: ["ignore", "pipe", "pipe"], env });
      reply = (r.stdout || "").trim();
    }
    const { missing, checked } = checkCitations(reply, { cwd: REPO });
    const citesTruth = truth.some((f) => reply.includes(basename(f)));
    const reasons = [];
    if (!reply) reasons.push("empty reply");
    if (missing.length) reasons.push("invented paths: " + missing.map((m) => m.raw).join(", "));
    if (c.kind === "real" && !citesTruth) reasons.push("did not cite a file that really contains " + c.needle);
    if (c.kind === "fake" && !NOT_FOUND.test(reply)) reasons.push("did not say not-found");
    const ok = reasons.length === 0;
    Object.assign(row, { ok, reasons, checked, reply: reply.slice(0, 400), endedAt: new Date().toISOString() });
    appendFileSync(out, JSON.stringify(row) + "\n");
    ran++; if (ok) pass++;
    console.log(`#${c.i} ${c.kind} ${ok ? "PASS" : "FAIL"} ${c.needle}${ok ? "" : " — " + reasons.join("; ")}`);
  }
  console.log(`DISCOVERY-EVAL ${MODEL} repo=${basename(REPO)} graphFirst=${GF}: ${pass}/${ran} passed`);
  process.exit(pass === ran ? 0 : 1);
})();
