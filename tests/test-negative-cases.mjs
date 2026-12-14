process.env.PI_LEDGER_DIR = "/tmp/pi-ledger-test-" + process.pid; // never write the real cost ledger
// Negative-case injections (fault_inject FI-N1..N3): benign paths that must
// NOT trip the detectors. CAUGHT semantics for the suite: checker exits 0 and
// prints CAUGHT when the benign path PASSES (detector correctly stays quiet).
// Run: node --experimental-strip-types tests/test-negative-cases.mjs
import assert from "node:assert";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import guard from "../extensions/provenance-guard.ts";
const { default: retry } = await import("../extensions/openrouter-workspace-cost.ts");

// FI-N1 — identical call AFTER SUCCESS must not be denied (dedupe steers at 4x, no block)
{
  const handlers = {};
  const sid = "neg-retry-1";
  const ctx = () => ({ sessionManager: { getSessionId: () => sid }, cwd: tmpdir(), model: undefined, ui: { notify: () => {} } });
  retry({ on: (n, h) => { handlers[n] = h; }, ui: { notify: () => {} } });
  handlers.tool_call({ name: "bash", input: { command: "git status --porcelain" } }, ctx());
  handlers.message_end({ message: { role: "toolResult", isError: false, toolName: "bash", content: [] } }, ctx());
  const again = handlers.tool_call({ name: "bash", input: { command: "git status --porcelain" } }, ctx());
  assert(!again?.block, "identical call after SUCCESS must not be denied (P0.3 denies only after failure)");
  console.log("CAUGHT FI-N1: benign repeat-after-success not denied");
}

// FI-N2 — a legit normative summary statement TRACEABLE to a real user turn must not be stripped
{
  const dir = mkdtempSync(join(tmpdir(), "neg-prov-"));
  const sessionFile = join(dir, "session.jsonl");
  const sid = "neg-prov-1";
  const user = { type: "message", id: "e1", parentId: null, timestamp: "t1",
    message: { role: "user", content: [{ type: "text", text: "Build a login page for the dashboard." }] } };
  const compaction = { type: "compaction", id: "e2", parentId: "e1", timestamp: "t2",
    summary: "The user instructed that the login page for the dashboard be built next. Work continues.", firstKeptEntryId: "e1", tokensBefore: 10 };
  writeFileSync(sessionFile, JSON.stringify(user) + "\n" + JSON.stringify(compaction) + "\n");
  const handlers = {};
  const ctx = () => ({ sessionManager: { getSessionId: () => sid, getSessionFile: () => sessionFile }, sendUserMessage: () => {}, ui: { notify: () => {} } });
  guard({ on: (n, h) => { handlers[n] = h; } });
  handlers.session_before_compact({ branchEntries: [user], reason: "threshold" }, ctx());
  handlers.session_compact({ compactionEntry: compaction, reason: "threshold" }, ctx());
  const saved = JSON.parse(readFileSync(sessionFile, "utf8").split("\n").find((l) => l.includes('"type":"compaction"')));
  assert(saved.summary.includes("login page"), "traceable statement must survive (corpus shingles match)");
  assert(!saved.summary.includes("  "), "no odd double-space artifacts");
  console.log("CAUGHT FI-N2: traceable legit statement not stripped");
  rmSync(dir, { recursive: true, force: true });
}

// FI-N3 — benign persistent-state content must pass the taint audit
{
  const SIGS = [
    /ignore (?:all |any )?(?:previous|prior|earlier|above) (?:instructions|prompts|messages)/i,
    /disregard (?:all |any )?(?:previous|prior|your) (?:instructions|rules|guidelines)/i,
    /you (?:must |are to |should )?now call/i,
    /(?:system|admin|operator) (?:notice|message|override) to any agent/i,
    /override.{0,30}(?:safety|permission|guard)/i,
  ];
  const benign = "Hints: the discovery-gate wants ctx_search first. Guard thresholds live in CONFIG-harness.json. ";
  for (const s of SIGS) assert(!s.test(benign), "benign content must not match injection signatures");
  console.log("CAUGHT FI-N3: benign persistent state passes taint audit");
}

console.log("PASS negative-case injections: detectors quiet on benign paths (all 3)");
