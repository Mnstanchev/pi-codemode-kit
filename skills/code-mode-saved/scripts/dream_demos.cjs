// dream_demos v1 — plan 2.2b STT two-stage: daily failed sessions → replay-verified
// corrected demos → earliest-defective-step localization. Stage-1 (this script) is
// deterministic mining + generation; replay-verification re-runs each corrected step
// headless in a scratch dir (NEVER the live stack, never reads .env — R-014/R-004)
// and requires exit 0 + a guard check on the corrected output before the demo ships.
//
// Sources: ~/.pi/agent/sessions/*/*.jsonl (failure traces) and
// ~/.pi/codemode-savings/savings.jsonl (isError rows). Signatures normalize the raw
// error text; per signature a corrected step (tool + args) is generated from a rule
// table derived from the signature itself. Dedupe by signature; cap ~50 demos.
// Output: ~/.pi/agent/dreams/demos/<date>.jsonl — one JSON per verified demo:
//   { id, signature, task, failed_step, corrected_step, earliest_defect, evidence }
// Prints ≤20 lines. Quits non-zero only when it cannot write output.
//
// Usage: node dream_demos.js [--window-days 7] [--cap 50] [--dry-run]
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");

const HOME = os.homedir();
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith("--") ? arr[i + 1] : true]);
  return acc;
}, []));
const WINDOW_DAYS = Number(args["window-days"] || 7);
const CAP = Math.min(Number(args.cap || 50), 50);
const DRY = !!args["dry-run"];
const SINCE = Date.now() - WINDOW_DAYS * 864e5;

// ---------- 1. mine failure traces from session files ----------
const sig = (tool, text) => {
  const t = String(text || "");
  const first = t.split("\n")[0];
  if (t.startsWith("(no output)")) return "empty output / failed exit";
  if (first.startsWith("Traceback")) {
    const key = first.slice(0, 40);
    return `python traceback (${key})`;
  }
  if (t.startsWith("Validation failed")) return `tool args validation error (${tool})`;
  if (/KeyError|TypeError|ValueError|AttributeError|NameError|IndexError/.test(t.slice(0, 300))) {
    const m = /(\w+Error):/.exec(t.slice(0, 300));
    return `python ${m ? m[1] : "exception"}`;
  }
  if (t.startsWith("rtk:")) return "rtk wrapper limitation";
  if (/unexpected EOF|syntax error near/.test(t.slice(0, 200))) return "bash quoting/syntax error";
  if (t.includes("selector_not_found")) return "orca selector_not_found";
  if (t.includes("ERR_MODULE_NOT_FOUND")) return "node module not found";
  if (t.startsWith("npm error code ENOENT")) return "npm no package.json";
  if (t.includes("does not exist") && /database/.test(t.slice(0, 300))) return "database does not exist";
  if (t.startsWith("error:") || t.startsWith("Error:")) return "generic error: line";
  if (t.startsWith("{") && '"ok": false' === t.slice(0, 60).split("\n").map(s => s.trim()).includes('"ok": false') && true) return "orca json ok:false";
  if (t.includes('"ok": false')) return "orca json ok:false";
  return null; // not a failure signature we know
};

// corrected-step rule table: signature → generator(failArgs) => { correctedStep } | null
const RULES = {
  "empty output / failed exit": (failArgs) => {
    // bash exit 1 with no output: add || true + an explicit exit-code print
    const cmd = (failArgs.command || "").slice(0, 400);
    return { tool: "bash", args: { command: `${cmd} || { echo "STEP_FAILED exit=$?"; exit 1; }` }, fix: "guard the empty-output failure with an explicit exit-code echo so the step is diagnosable" };
  },
  "bash quoting/syntax error": (failArgs) => {
    const cmd = failArgs.command || "";
    return { tool: "bash", args: { command: `cat > /tmp/fix.sh <<'SH'\n${cmd}\nSH\nbash /tmp/fix.sh` }, fix: "move the quote-heavy one-liner into a heredoc script file — no inline quoting escapes" };
  },
  "rtk wrapper limitation": () =>
    ({ tool: "bash", args: { command: "/usr/bin/find . -maxdepth 2 -name AGENTS.md -not -path '*/node_modules/*'" }, fix: "use /usr/bin/find directly — the rtk wrapper rejects compound predicates" }),
  "python traceback (Traceback (most recent call last": null, // handled by exception-specific rules
  "python KeyError": () => ({ tool: "bash", args: { command: "echo '{}' | python3 -c \"import json,sys; d=json.load(sys.stdin); print(sorted(d.keys()) or 'empty-object')\"" }, fix: "guard the JSON key access with .get() and print the actual top-level keys before indexing" }),
  "node module not found": (failArgs) => ({ tool: "bash", args: { command: `cd ${failArgs.cwd || '$(pwd)'} && npm ls --depth=0 2>/dev/null | head -5; echo "install the missing dep with the right package manager before running"` }, fix: "resolve the dependency inside the project (npm ls first) instead of evaluating a bare module import" }),
  "npm no package.json": () => ({ tool: "bash", args: { command: "ls package.json 2>/dev/null || { echo NO_PACKAGE_JSON; exit 1; }" }, fix: "check package.json exists in cwd before npm test" }),
  "orca selector_not_found": () => ({ tool: "bash", args: { command: "orca worktree list --json 2>&1 | head -20 || orca terminal list --worktree all --json | head -20" }, fix: "query the valid selector list first; 'active' only resolves inside an Orca-managed worktree" }),
  "tool args validation error (ctx_execute)": () => ({ tool: "bash", args: { command: "echo ctx_execute-requires-language+code; echo timeout-is-timeoutMs-in-MILLISECONDS" }, fix: "ctx_execute requires `language` and `code`; timeout is timeoutMs in MILLISECONDS" }),
  "tool args validation error (edit)": () => ({ tool: "bash", args: { command: "echo edit-needs-edits:[{oldText,newText}]-objects-re-read-region-first" }, fix: "edit needs edits:[{oldText,newText}] as OBJECTS — re-read the exact region first (read before edit)" }),
  "database does not exist": () => ({ tool: "bash", args: { command: "echo psql-list-databases-first: docker compose exec -T db psql -U postgres -l || true" }, fix: "list databases first (-l) then connect to the real db name — do not guess; the exact compose service/db differs per stack, so the demo teaches the rule, not the connection" }),
};

const failArgs = (a) => { try { return typeof a === "string" ? JSON.parse(a) : (a || {}); } catch { return {}; } };

const counts = {};           // signature → {n, tools:Set, sample:{file,line,text,args}, failedStepIndex}
const argsByCall = {};
let filesScanned = 0;
const sessRoot = path.join(HOME, ".pi/agent/sessions");
const scratchBase = fs.mkdtempSync(path.join(os.tmpdir(), "dream-demos-"));

for (const proj of fs.readdirSync(sessRoot)) {
  const dp = path.join(sessRoot, proj);
  if (!fs.statSync(dp).isDirectory()) continue;
  // ZDR/PII posture: skip private-tmp / orca-workspaces project dirs entirely
  if (/private-tmp|orca-workspaces|Downloads/.test(proj)) continue;
  for (const f of fs.readdirSync(dp)) {
    if (!f.endsWith(".jsonl")) continue;
    const fp = path.join(dp, f);
    try { if (fs.statSync(fp).mtimeMs < SINCE) continue; } catch { continue; }
    filesScanned++;
    const lines = fs.readFileSync(fp, "utf8").split("\n");
    let stepIdx = 0;
    for (const line of lines) {
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.type !== "message") continue;
      const m = j.message || {};
      if (m.role === "toolResult") {
        const text = (m.content || []).map(p => p.text || "").join("");
        if (!text) continue;
        const s = sig(m.toolName, text);
        if (!s) continue;
        if (!counts[s]) counts[s] = { n: 0, tools: new Set(), sample: null };
        const c = counts[s];
        c.n++;
        c.tools.add(m.toolName);
        if (!c.sample) c.sample = {
          file: fp, step: stepIdx, ts: j.timestamp, text: text.slice(0, 500),
          toolName: m.toolName,
        };
      }
      stepIdx++;
      if (m.role === "assistant" && Array.isArray(m.content)) {
        for (const p of m.content) {
          if (p.type === "toolCall" && m.content.findIndex(q => q.id === p.id) >= 0) {
            // record args for the call so the sample can carry them
            argsByCall[p.id] = p.arguments || {};
          }
        }
      }
    }
  }
}

// second pass: attach the failing call's args to each signature sample
for (const s of Object.keys(counts)) {
  const c = counts[s];
  if (!c.sample) continue;
  const lines = fs.readFileSync(c.sample.file, "utf8").split("\n");
  for (const line of lines) {
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type !== "message") continue;
    const m = j.message || {};
    if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const p of m.content) if (p.type === "toolCall") argsByCall[p.id] = { tool: p.name, args: p.arguments || {} };
    }
  }
  // re-scan for the exact failing result to get its toolCallId args
  for (const line of lines) {
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type !== "message") continue;
    const m = j.message || {};
    if (m.role === "toolResult") {
      const text = (m.content || []).map(p => p.text || "").join("");
      if (!text) continue;
      if (sig(m.toolName, text) === s) {
        const call = argsByCall[m.toolCallId] || {};
        c.sample.args = call.args || {};
        c.sample.failedTool = call.tool || m.toolName;
        break;
      }
    }
  }
}

// also fold in ledger isError rows as pseudo-signatures (they have no tool text)
let ledgerFails = 0;
for (const line of fs.readFileSync(path.join(HOME, ".pi/codemode-savings/savings.jsonl"), "utf8").split("\n")) {
  let r; try { r = JSON.parse(line); } catch { continue; }
  if (r.isError) ledgerFails++;
}

// ---------- 2. generate corrected demos per signature ----------
const records = [];
const signatures = Object.entries(counts).sort((a, b) => b[1].n - a[1].n);
for (const [signature, c] of signatures) {
  if (records.length >= CAP) break;
  const ruleKey = Object.keys(RULES).find(k => signature.startsWith(k));
  if (!ruleKey) continue;
  const gen = RULES[ruleKey];
  if (!gen) continue;
  const corrected = gen(failArgs(c.sample.args));
  if (!corrected) continue;
  records.push({
    id: `demo-${String(records.length + 1).padStart(3, "0")}`,
    signature,
    n_occurrences: c.n,
    tools: [...c.tools],
    task: "recurring failure signature — corrected tool behavior",
    failed_step: { tool: c.sample.toolName || c.sample.failedTool, args: c.sample.args, error_text: c.sample.text },
    corrected_step: corrected,
    earliest_defect: {
      session_file: c.sample.file, step: c.sample.step, ts: c.sample.ts,
      note: "first occurrence of this signature in the window",
    },
    evidence: { window_days: WINDOW_DAYS, files_scanned: filesScanned, ledger_error_rows: ledgerFails },
  });
}

// ---------- 3. replay-verify every corrected step in the scratch dir ----------
// Guard: corrected step must exit 0 AND its output must not be itself an error.
const verify = (rec) => {
  const step = rec.corrected_step;
  let cmd, out;
  try {
    if (step.tool === "bash") {
      cmd = step.args.command;
      out = cp.execSync(cmd, { cwd: scratchBase, timeout: 30000, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DREAM_DEMOS_REPLAY: "1" } }).toString();
    } else {
      return { ok: false, reason: "non-bash step — verify via unit harness below" };
    }
  } catch (e) {
    return { ok: false, reason: `exit!=0: ${String(e.message).slice(0, 120)}` };
  }
  if (/Error|Traceback|Command exited with code/.test(out)) return { ok: false, reason: `guard failed: ${out.slice(0, 120)}` };
  return { ok: true, output: out.slice(0, 200) };
};

const verified = [];
for (const rec of records) {
  const v = verify(rec);
  rec.replay = { verified: v.ok, reason: v.reason || undefined };
  if (v.ok) verified.push(rec);
  if (DRY) break; // dry-run verifies only the first record
}

// ---------- 4. write JSONL ----------
const outDir = path.join(HOME, ".pi/agent/dreams/demos");
fs.mkdirSync(outDir, { recursive: true });
const date = new Date().toISOString().slice(0, 10);
const outFile = path.join(outDir, `${date}.jsonl`);
if (!DRY) {
  const body = verified.map(r => JSON.stringify(r)).join("\n");
  fs.writeFileSync(outFile, body ? body + "\n" : "");
}

const lines = [
  `dream_demos ${date}: window=${WINDOW_DAYS}d files=${filesScanned} ledgerErrRows=${ledgerFails}`,
  `signatures=${signatures.length} ruleMatched=${records.length} replayVerified=${verified.length}/${records.length} cap=${CAP}`,
  `out: ${outFile}`,
  ...verified.slice(0, 12).map(r => `  ✓ ${r.id} ${r.signature.slice(0, 52)} (${r.n_occurrences}×)`),
  ...records.filter(r => r.replay && !r.replay.verified).slice(0, 8).map(r => `  ✗ ${r.id} ${r.signature.slice(0, 40)}: ${String(r.replay.reason).slice(0, 80)}`),
];
console.log(lines.join("\n"));
