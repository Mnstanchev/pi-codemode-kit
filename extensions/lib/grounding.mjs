// grounding — pure helpers shared by grounding-guard.ts and bin/discovery-eval.js.
// (1) checkCitations: every file path (+ :line) an answer cites must exist on disk.
// (2) discoveryBlock: grep/find/read of CODE before any codebase-memory graph call.
// Plain .mjs so node can import it without a TS loader (unit-testable, eval-usable).
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const HOME = homedir();
const EXT = "ts|tsx|js|jsx|mjs|cjs|py|md|json|yml|yaml|sh|css|html|go|rs|toml|sql|php|vue|svelte";
// A path needs at least one "/" (bare filenames are too ambiguous to judge) and a known extension.
// The lookbehind rejects URL fragments and mid-token matches.
const PATH_RE = new RegExp(
  String.raw`(?<![\w/.:@-])((?:~|\.{1,2})?/?(?:[\w@.-]+/)+[\w@.-]+\.(?:${EXT}))(?::(\d+)(?:[-–](\d+))?)?(?![\w/])`,
  "g",
);
// Text right before a path that says "this file does not exist yet" (a proposal, not a claim).
const PROPOSAL_RE = /\b(creat\w*|add\w*|new|will|would|should|propos\w*|writ\w*|generat\w*|install\w*|scaffold\w*|to be)\b[^.\n]{0,60}$/i;

// The sentence around a path says the file is absent ("X does not exist"): the model is reporting the
// gap honestly — that is the behaviour we want, so it must not be sent back for citing the name.
const NEGATION_RE = /\b(does(?:n't| not) exist|do(?:es)? not exist|no such|not found|couldn'?t find|could not find|can'?t find|cannot find|unable to find|is missing|are missing|missing|absent|unverified|not present|isn'?t (?:there|present|a file)|no file named|nonexistent|non-existent)\b/i;
const sentenceAround = (text, i, len) => {
  const a = Math.max(text.lastIndexOf(".\n", i), text.lastIndexOf("\n", i), text.lastIndexOf(". ", i), 0);
  const nl = text.indexOf("\n", i + len), dot = text.indexOf(". ", i + len);
  const ends = [nl, dot].filter((n) => n >= 0);
  return text.slice(a, ends.length ? Math.min(...ends) : text.length);
};

function candidates(p, cwd, roots) {
  if (p.startsWith("~/")) return [join(HOME, p.slice(2))];
  if (p.startsWith("/")) return [p];
  const rel = p.replace(/^\.\//, "");
  return [cwd, join(HOME, ".pi", "agent"), ...roots].filter(Boolean).map((r) => resolve(r, rel));
}

function lineCount(file) {
  try { return readFileSync(file, "utf8").split("\n").length; } catch { return null; }
}

/** @returns {{checked:number, missing:{raw:string, why:string}[]}} */
export function checkCitations(text, { cwd = process.cwd(), roots = [] } = {}) {
  const seen = new Set();
  const missing = [];
  let checked = 0;
  for (const m of String(text || "").matchAll(PATH_RE)) {
    const [, p, l1, l2] = m;
    if (p.includes("*") || seen.has(m[0])) continue;
    seen.add(m[0]);
    const before = text.slice(Math.max(0, m.index - 80), m.index);
    if (PROPOSAL_RE.test(before)) continue;
    if (NEGATION_RE.test(sentenceAround(text, m.index, m[0].length))) continue;
    checked++;
    const found = candidates(p, cwd, roots).find((c) => { try { return existsSync(c) && statSync(c).isFile(); } catch { return false; } });
    if (!found) { missing.push({ raw: m[0], why: "no such file" }); continue; }
    const n = l1 ? lineCount(found) : null;
    const hi = Number(l2 || l1);
    if (n !== null && hi > n) missing.push({ raw: m[0], why: `line ${hi} is beyond end of file (${n} lines)` });
  }
  return { checked, missing: missing.slice(0, 8) };
}

export const GRAPH_TOOLS = new Set([
  "search_graph", "search_code", "query_graph", "trace_path", "get_code_snippet",
  "get_architecture", "check_index_coverage", "detect_changes", "index_repository",
]);
export const isGraphCall = (toolName, input) =>
  GRAPH_TOOLS.has(toolName) ||
  (toolName === "mcp__codebase_memory_mcp") ||
  (toolName === "mcp" && /codebase-memory|search_graph|trace_path|query_graph/.test(JSON.stringify(input || {})));

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|php|vue|svelte|sh|css|html|sql)\b/;
const EXEMPT_PATH = /(^|[\s"'=])(~|\$HOME|\/Users\/[^/\s"']+)\/\.pi\/|\/tmp\/|node_modules\//;
// A search tool at the START of a command segment (not after `|`: filtering output is fine).
const SEARCH_CMD = /(?:^|[;&(]|&&)\s*(?:sudo\s+)?(?:rtk\s+)?(?:rg|grep|egrep|fgrep|ag|ack|fd|find|git\s+grep)\b/;
const DUMP_CMD = /(?:^|[;&(]|&&)\s*(?:rtk\s+)?(?:cat|head|tail|sed|less|bat|nl)\b[^|;&]*/;

export const GRAPH_FIRST_REASON =
  "GRAPH-FIRST gate: no codebase-memory graph call yet this session. Call search_graph / search_code / trace_path " +
  'with project="<graph_project or likely_projects[0] from session-start>" FIRST. If the graph returns nothing, ' +
  "grep/read of code is then allowed (an empty graph answer counts). Never cite a path or symbol you have not seen in a tool result.";

/** @returns {string|null} block reason, or null when the call is allowed */
export function discoveryBlock(toolName, input) {
  const i = input || {};
  let cmd = "";
  if (toolName === "bash") cmd = String(i.command || "");
  else if (toolName === "ctx_execute" && /^(shell|bash|sh)$/.test(String(i.language || ""))) cmd = String(i.code || "");
  else if (toolName === "read") {
    const p = String(i.path || "");
    return CODE_EXT.test(p) && !EXEMPT_PATH.test(" " + p) && !p.startsWith("/tmp/") ? GRAPH_FIRST_REASON : null;
  } else return null;
  if (!cmd || EXEMPT_PATH.test(cmd)) return null;
  if (SEARCH_CMD.test(cmd)) return GRAPH_FIRST_REASON;
  const d = cmd.match(DUMP_CMD);
  return d && CODE_EXT.test(d[0]) ? GRAPH_FIRST_REASON : null;
}
