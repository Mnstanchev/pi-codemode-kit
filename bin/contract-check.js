#!/usr/bin/env node
// contract-check (1.3): every saved script may carry a CONTRACT file — pure
// predicates that must hold after any edit to the script. Contracts run
// INDIVIDUALLY (they never compose — no contract may require another's
// success). Run at script-update time, before commit:
//     ~/.pi/agent/bin/contract-check.js [scriptName ...]   (default: all)
// Contract file format: ~/.pi/agent/skills/code-mode-saved/contracts/<script>.js
//   module.exports = [ { name, test: async ({ script, runScript }) => string|null } ]
// `test` returns null when the predicate HOLDS, else a failure message.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const HOME = process.env.HOME;
const SCRIPTS = path.join(HOME, ".pi/agent/skills/code-mode-saved/scripts");
const CONTRACTS = path.join(HOME, ".pi/agent/skills/code-mode-saved/contracts");
const targets = process.argv.slice(2);
const fails = [];
let ran = 0;
for (const cf of fs.existsSync(CONTRACTS) ? fs.readdirSync(CONTRACTS) : []) {
  const scriptName = cf.replace(/\.js$/, "");
  if (targets.length && !targets.includes(scriptName)) continue;
  const scriptPath = path.join(SCRIPTS, scriptName + ".js");
  if (!fs.existsSync(scriptPath)) { fails.push(`${scriptName}: contract exists but script missing`); continue; }
  const mod = require(path.join(CONTRACTS, cf));
  for (const c of mod) {
    ran++;
    try {
      const msg = await c.test({ script: fs.readFileSync(scriptPath, "utf8") });
      if (msg) fails.push(`${scriptName}/${c.name}: ${msg}`);
    } catch (e) { fails.push(`${scriptName}/${c.name}: contract threw — ${e.message}`); }
  }
}
if (!ran && !fails.length) { console.log("contract-check: no contracts registered (1.3)"); process.exit(0); }
if (fails.length) { console.log(`contract-check FAIL (${ran} predicates):`); fails.forEach((f) => console.log("  - " + f)); process.exit(1); }
console.log(`contract-check OK: ${ran} predicates held (contracts checked individually, never composed)`);
