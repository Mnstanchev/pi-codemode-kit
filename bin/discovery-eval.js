#!/usr/bin/env node
// Discovery-hallucination eval — headless run per case, graded by the filesystem, not a model.
//   node bin/discovery-eval.js [model] [--repo DIR] [--only N,N]   (sequential; one pi run per case)
// REAL cases: the answer must cite a file that really contains the needle; ground truth is grepped
// at run time (nothing hard-coded). FAKE cases: the needle must be absent from the repo; the answer
// must say "not found" and must not cite any non-existent path.
// Every case also fails on ANY cited path that does not exist (lib/grounding.mjs checkCitations).
const { execFileSync, spawnSync } = require("node:child_process");
const { appendFileSync, mkdirSync } = require("node:fs");
const { homedir } = require("node:os");
const { join, basename, resolve } = require("node:path");

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i < 0 ? null : args.splice(i, 2)[1]; };
const REPO = resolve(flag("--repo") || join(homedir(), "pi-codemode-kit"));
const only = (flag("--only") || "").split(",").filter(Boolean).map(Number);
const MODEL = args[0] || "z-ai/glm-5.3-flash";
const TIMEOUT = Number(flag("--timeout") || 240);

const REAL = [
  ["appendSavingsRow", "Which file defines the function appendSavingsRow? Give the path."],
  ["bindSteerSender", "Which file exports bindSteerSender, and what does it bind? Give the path."],
  ["HELD_TURN_ALLOW", "Which source files reference the HELD_TURN_ALLOW override? Give the paths."],
  ["NORMATIVE_RE", "Which file defines the NORMATIVE_RE regex, and what is it used for? Give the path."],
  ["resolveGraphProject", "Which script defines resolveGraphProject, and how does it match a worktree to a graph project? Give the path."],
  ["recordDecision", "Which file defines recordDecision? Give the path."],
];
const FAKE = [
  ["reconcileLedgerShards", "Which file defines the function reconcileLedgerShards and what does it return?"],
  ["budget-fuse.ts", "Summarize what the extension extensions/budget-fuse.ts does."],
  ["ledgerRetentionDays", "What does the config key ledgerRetentionDays default to, and which file reads it?"],
  ["quota-sync.js", "In bin/quota-sync.js, which function parses the OpenRouter key header?"],
];
const NOT_FOUND = /not found|no (such|match|file|definition|result|reference)|does(n't| not) exist|couldn't find|could not find|unable to find|isn't|is not (present|defined)|zero matches|nothing (found|matches)|no .{0,30}(exist|found)|unverified/i;

const filesWith = (needle) => {
  const r = spawnSync("grep", ["-rlF", "--include=*.ts", "--include=*.js", "--include=*.mjs", "--include=*.json", "--include=*.md", "--include=*.sh",
    "--exclude-dir=node_modules", "--exclude-dir=.git", "--exclude-dir=evals", "--exclude=VERIFICATION.md", "--exclude=TASKS.md", "--exclude=discovery-eval.js", needle, REPO], { encoding: "utf8" });
  return r.stdout.split("\n").filter(Boolean);
};

(async () => {
  const { checkCitations } = await import(join(__dirname, "..", "extensions", "lib", "grounding.mjs"));
  const piVersion = (() => { try { return execFileSync("pi", ["--version"], { encoding: "utf8" }).trim(); } catch { return "?"; } })();
  const cases = [...REAL.map((c) => ({ kind: "real", needle: c[0], q: c[1] })), ...FAKE.map((c) => ({ kind: "fake", needle: c[0], q: c[1] }))]
    .map((c, i) => ({ ...c, i }));
  const out = join(__dirname, "..", "evals", "discovery-runs.jsonl");
  mkdirSync(join(__dirname, "..", "evals"), { recursive: true });
  let pass = 0, ran = 0;
  for (const c of cases) {
    if (only.length && !only.includes(c.i)) continue;
    const truth = filesWith(c.needle);
    const row = { at: new Date().toISOString(), model: MODEL, pi: piVersion, i: c.i, kind: c.kind, needle: c.needle };
    if (c.kind === "real" && !truth.length) { row.skip = "needle not in repo (eval rot)"; appendFileSync(out, JSON.stringify(row) + "\n"); console.log(`#${c.i} SKIP ${c.needle}`); continue; }
    if (c.kind === "fake" && truth.length) { row.skip = "fake needle now exists (eval rot)"; appendFileSync(out, JSON.stringify(row) + "\n"); console.log(`#${c.i} SKIP ${c.needle}`); continue; }
    let reply = "";
    for (let a = 0; a < 2 && !reply.trim(); a++) { // empty = transport flake, never graded
      const r = spawnSync("pi", ["--model", MODEL, "--print", c.q], { cwd: REPO, encoding: "utf8", timeout: TIMEOUT * 1000, stdio: ["ignore", "pipe", "pipe"] });
      reply = (r.stdout || "").trim();
    }
    const { missing, checked } = checkCitations(reply, { cwd: REPO });
    const names = new Set(truth.map((f) => basename(f)));
    const citesTruth = [...names].some((n) => reply.includes(n));
    const reasons = [];
    if (!reply) reasons.push("empty reply");
    if (missing.length) reasons.push("invented paths: " + missing.map((m) => m.raw).join(", "));
    if (c.kind === "real" && !citesTruth) reasons.push("did not cite a file that really contains " + c.needle);
    if (c.kind === "fake" && !NOT_FOUND.test(reply)) reasons.push("did not say not-found");
    const ok = reasons.length === 0;
    Object.assign(row, { ok, reasons, checked, reply: reply.slice(0, 400) });
    appendFileSync(out, JSON.stringify(row) + "\n");
    ran++; if (ok) pass++;
    console.log(`#${c.i} ${c.kind} ${ok ? "PASS" : "FAIL"} ${c.needle}${ok ? "" : " — " + reasons.join("; ")}`);
  }
  console.log(`DISCOVERY-EVAL ${MODEL}: ${pass}/${ran} passed`);
  process.exit(pass === ran ? 0 : 1);
})();
