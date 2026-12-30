import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const home = mkdtempSync(join(tmpdir(), "learn-daily-"));
const env = { ...process.env, HOME: home };
const dir = join(home, ".pi/codemode-savings");
mkdirSync(dir, { recursive: true });
const now = new Date().toISOString();
writeFileSync(join(dir, "savings.jsonl"), [
  JSON.stringify({ ts: now, isError: true, sessionId: "s1", toolName: "bash", model: "m" }),
  JSON.stringify({ ts: now, isError: true, sessionId: "s2", toolName: "bash", model: "m" }),
  JSON.stringify({ ts: now, isError: true, sessionId: "s1", toolName: "bash", model: "m" }),
].join("\n") + "\n");

const kit = new URL("..", import.meta.url).pathname;
const out = execFileSync("python3", [join(kit, "bin/learn-daily.py"), "--dry-run"], { env, encoding: "utf8" });
assert.match(out, /1 candidate signatures/, "same-model bash errors across 2 sessions qualify");

const run = execFileSync("python3", [join(kit, "bin/learn-daily.py")], { env, encoding: "utf8" });
const ledger = join(home, ".pi/agent/evals/mistake-ledger.jsonl");
assert.ok(existsSync(ledger), "mistake ledger written");
const row = JSON.parse(readFileSync(ledger, "utf8").trim().split("\n")[0]);
assert.equal(row.source, "savings-error");
assert.equal(row.count, 3);
assert.equal(row.reproduce_required, true);
const cands = JSON.parse(readFileSync(join(home, ".pi/agent/rulings/candidates.json"), "utf8"));
assert.equal(Object.keys(cands.candidates).length, 1);
console.log("test-learn-daily OK");
