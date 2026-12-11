#!/usr/bin/env node
// tasks.mjs — machine-locked task status (Anthropic long-running-harness practice: a JSON feature list
// whose agents may change ONLY the status/passes field; models overwrite Markdown far more often than JSON).
//   tasks.mjs init  [TASKS.md]     build tasks.json from the `- [status] id title` lines (never overwrites)
//   tasks.mjs set <id> <status>    the ONLY mutator: updates tasks.json AND the [status] token in TASKS.md
//   tasks.mjs check                exit 1 if tasks.json and TASKS.md disagree (drift = someone hand-edited)
//   tasks.mjs list [status]
// Run from the repo root (or pass --dir). Statuses: pending | done | blocked | n/a. passes === (status === "done").
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const di = argv.indexOf("--dir");
const DIR = resolve(di >= 0 ? argv.splice(di, 2)[1] : process.cwd());
const MD = join(DIR, "TASKS.md"), JS = join(DIR, "tasks.json");
const STATUSES = ["pending", "done", "blocked", "n/a"];
const LINE = /^(\s*- )\[(pending|done|blocked|n\/a)\]\s+(\S+)\s+(.*)$/;

const parse = () => readFileSync(MD, "utf8").split("\n").flatMap((l) => { const m = l.match(LINE); return m ? [{ id: m[3], title: m[4].slice(0, 120), status: m[2], passes: m[2] === "done" }] : []; });
const load = () => JSON.parse(readFileSync(JS, "utf8"));
const [cmd, a, b] = argv;

if (cmd === "init") {
  if (existsSync(JS)) { console.error("tasks.json exists — refusing to overwrite (use `set`)"); process.exit(1); }
  const t = parse(); writeFileSync(JS, JSON.stringify(t, null, 2) + "\n"); console.log(`tasks.json: ${t.length} tasks`);
} else if (cmd === "set") {
  if (!STATUSES.includes(b)) { console.error(`status must be one of ${STATUSES.join("|")}`); process.exit(2); }
  const t = load(), row = t.find((x) => x.id === a);
  if (!row) { console.error(`unknown task id: ${a}`); process.exit(2); }
  row.status = b; row.passes = b === "done";
  writeFileSync(JS, JSON.stringify(t, null, 2) + "\n");
  const lines = readFileSync(MD, "utf8").split("\n").map((l) => { const m = l.match(LINE); return m && m[3] === a ? `${m[1]}[${b}] ${m[3]} ${m[4]}` : l; });
  writeFileSync(MD, lines.join("\n")); console.log(`${a} -> ${b}`);
} else if (cmd === "check") {
  const md = new Map(parse().map((x) => [x.id, x.status])), js = new Map(load().map((x) => [x.id, x.status]));
  const bad = [...new Set([...md.keys(), ...js.keys()])].filter((id) => md.get(id) !== js.get(id)).map((id) => `${id}: TASKS.md=${md.get(id) ?? "∅"} tasks.json=${js.get(id) ?? "∅"}`);
  if (bad.length) { console.error("DRIFT — use `tasks.mjs set`, never hand-edit:\n" + bad.join("\n")); process.exit(1); }
  console.log(`tasks: ${md.size} in sync`);
} else if (cmd === "list") {
  for (const x of load().filter((r) => !a || r.status === a)) console.log(`[${x.status}] ${x.id} ${x.title}`);
} else { console.error("usage: tasks.mjs init|set <id> <status>|check|list [status]"); process.exit(2); }
