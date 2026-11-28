#!/usr/bin/env node
// read-ledger.js — dependency-free reader for the pi-codemode-kit savings ledger.
// The ledger (~/.pi/codemode-savings/savings.jsonl) is agent-neutral JSON; this is
// its minimal per-script summary: runs, chars kept out of context, kept-out %.
// Usage: node read-ledger.js [path-to-savings.jsonl]
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const file = process.argv[2] || path.join(os.homedir(), ".pi", "codemode-savings", "savings.jsonl");
let rows;
try {
  rows = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
} catch (e) {
  console.error(`no ledger at ${file} (${e.message})`);
  process.exit(1);
}

const by = new Map();
for (const r of rows) {
  const name = r.runner || r.script || "(codemode)";
  const a = by.get(name) || { runs: 0, child: 0, kept: 0, out: 0, errors: 0 };
  a.runs++;
  a.child += r.childChars || 0;
  a.kept += r.keptOutChars || 0;
  a.out += r.outputChars || 0;
  if (r.isError) a.errors++;
  by.set(name, a);
}

console.log(`ledger: ${file} (${rows.length} runs)`);
console.log(`${"script".padEnd(22)}${"runs".padStart(5)}${"childChars".padStart(12)}${"keptOut".padStart(10)}${"kept%".padStart(7)}${"errors".padStart(7)}`);
let tChild = 0, tKept = 0;
for (const [name, a] of [...by.entries()].sort((x, y) => y[1].kept - x[1].kept)) {
  tChild += a.child; tKept += a.kept;
  const pct = a.child > 0 ? ((a.kept / a.child) * 100).toFixed(1) : "0.0";
  console.log(`${name.padEnd(22)}${String(a.runs).padStart(5)}${String(a.child).padStart(12)}${String(a.kept).padStart(10)}${(pct + "%").padStart(7)}${String(a.errors).padStart(7)}`);
}
const pct = tChild > 0 ? ((tKept / tChild) * 100).toFixed(1) : "0.0";
console.log(`${"TOTAL".padEnd(22)}${String(rows.length).padStart(5)}${String(tChild).padStart(12)}${String(tKept).padStart(10)}${(pct + "%").padStart(7)}`);
