// checkpoint-resume — PLAN §2 B2/B3: loop-protected auto-resume.
// When a worker session checkpoints (HANDOFF.md committed), spawn a fresh
// agent in the same worktree and prompt it to resume. Caps: chain < 3/day,
// minimum 15 min between auto-resumes (checkpoint-chain.mjs).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { decide, bumpChain } from "./checkpoint-chain.mjs";

const wt = process.argv[2];
const dry = process.argv.includes("--dry-run");
if (!wt) { console.error("usage: checkpoint-resume.mjs <worktree-path> [--dry-run]"); process.exit(1); }

const handoff = join(wt, "HANDOFF.md");
const text = existsSync(handoff) ? readFileSync(handoff, "utf8") : "";
const hash = createHash("md5").update(wt).digest("hex").slice(0, 12);
const stateFile = join(homedir(), ".pi", "agent", "checkpoint-resume", hash + ".json");
let lastResumeMs = 0;
try { lastResumeMs = JSON.parse(readFileSync(stateFile, "utf8")).lastResumeMs || 0; } catch {}

const d = decide({ handoffText: text, lastResumeMs, nowMs: Date.now() });
console.log(`checkpoint-resume: ${d.reason} (chain ${d.chain})`);
if (!d.allow) process.exit(d.reason === "chain-cap" ? 2 : 0);
if (dry) { console.log("dry-run: would auto-resume"); process.exit(0); }

writeFileSync(handoff, bumpChain(text, d.chain));
execFileSync("git", ["add", "HANDOFF.md"], { cwd: wt });
execFileSync("git", ["commit", "-q", "-m", `checkpoint: chain ${d.chain}`], { cwd: wt });
mkdirSync(join(homedir(), ".pi", "agent", "checkpoint-resume"), { recursive: true });
writeFileSync(stateFile, JSON.stringify({ lastResumeMs: Date.now() }));

const created = spawnSync("orca", ["terminal", "create", "--worktree", wt, "--command", "pi", "--json"], { encoding: "utf8" });
let handle;
try { const j = JSON.parse(created.stdout); handle = j?.result?.terminal?.handle ?? j?.result?.handle; } catch {}
if (handle) {
  spawnSync("orca", ["terminal", "send", "--terminal", handle, "--text", `Your predecessor checkpointed. Read HANDOFF.md at the repo root (checkpoint-chain: ${d.chain}) - verify state, continue the task.`, "--enter"]);
  console.log("resumed:", handle);
} else console.log("terminal create failed:", created.stderr || created.stdout);
