// @description Session-start hard gate in ONE call: ctx_resume + ctx_search (task as queries) + nearest codebase-memory project check, results stored via store("session_start"). Satisfies the discovery-gate (discovery-gate.ts recognizes this script by name). ARGS: {queries?: string[]}
// @requires ctx_resume, ctx_search, list_projects, bash, ctx_index, detect_changes
const queries = Array.isArray(ARGS.queries) && ARGS.queries.length ? ARGS.queries : ["current task context"];
const t0 = Date.now();
const [resume, search, projects] = await Promise.allSettled([
  tools.ctx_resume({}),
  tools.ctx_search({ queries, scope: "project" }),
  tools.list_projects({}),
]);

// Fail loud: if every discovery source is down, guessing is the only thing left — refuse.
const failed = [["ctx_resume", resume], ["ctx_search", search], ["list_projects", projects]]
  .filter(([, r]) => r.status !== "fulfilled").map(([n]) => n);
if (failed.length === 3) throw new Error("session-start: ctx_resume, ctx_search and list_projects ALL failed — discovery is down. Do NOT guess paths or structure; tell the user.");

// Resolve the graph project that covers THIS cwd. Workers sit in Orca
// worktrees (orca/workspaces/<repo>/<name>) while the index lives at the
// repo root (orca/projects/<repo> or any indexed path) — match by repo-name
// segment, not by cwd prefix. Without this, workers can't find the graph
// and fall back to grep.
function resolveGraphProject(listStr, cwd) {
  try {
    const list = JSON.parse(listStr);
    const items = Array.isArray(list) ? list : list.projects || [];
    const segs = cwd.split("/").filter(Boolean);
    // candidate repo names: the two path segments after orca/projects|workspaces, else the leaf
    const candidates = [];
    for (let i = 0; i < segs.length; i++) {
      if ((segs[i] === "projects" || segs[i] === "workspaces") && segs[i - 1] === "orca" && segs[i + 1]) {
        candidates.push(segs[i + 1]);
      }
    }
    if (segs.length) candidates.push(segs[segs.length - 1]);
    for (const p of items) {
      const root = String(p.root_path || "");
      const name = String(p.name || "");
      if (cwd.startsWith(root + "/") || cwd === root) return p.name;
      for (const c of candidates) {
        if (root.endsWith("/" + c) || name === "Users-user-" + c || name.endsWith("-" + c)) return p.name;
      }
    }
  } catch { /* fall through */ }
  return null;
}

// QuickJS sandbox has no `process` — resolve cwd via bash pwd
const pwdRes = await tools.bash({ command: "pwd", timeout: 10 });
const cwd = String(typeof pwdRes === "string" ? pwdRes : (pwdRes && pwdRes.output) || "").trim();
// Project map: flash models fail when cwd (e.g. ~) is not inside an indexed repo —
// they fall back to blind grep. Give them the map instead: dedupe by root, drop
// roots that no longer exist, rank by task words, list git repos with no graph.
// list_projects({}) is ~4.4 KB. With the local context-mode patch (nested
// script calls keep the raw result) one call is enough; without the patch it
// arrives as a "Cut, …" pointer, so fall back to pages small enough to stay
// under the 4096 B cut.
let items = [];
if (projects.status === "fulfilled") {
  const parse = (s) => { try { const j = JSON.parse(String(s)); return j.projects || (Array.isArray(j) ? j : null); } catch { return null; } };
  items = parse(projects.value) || [];
  if (!items.length) {
    try {
      for (let off = 0; off < 500; off += 12) {
        const got = parse(await tools.list_projects({ limit: 12, offset: off })) || [];
        items.push(...got);
        if (got.length < 12) break;
      }
    } catch { items = []; }
  }
}
const graphProject = resolveGraphProject(JSON.stringify({ projects: items }), cwd);
const byRoot = new Map();
for (const p of items) if (p.root_path && !byRoot.has(p.root_path)) byRoot.set(p.root_path, p.name);
const roots = [...byRoot.keys()];
const probe = await tools.bash({ timeout: 20, command:
  `for r in ${roots.map((r) => JSON.stringify(r)).join(" ")}; do [ -d "$r" ] && echo "ok $r"; done; ` +
  `for d in "$HOME"/orca/projects/*/; do if [ -e "$d/.git" ]; then echo "git \${d%/}"; fi; done; ` +
  `sed 's/^/yml /' "$HOME/.pi/agent/guard-exceptions.yml" 2>/dev/null || true; ` +
  `python3 -c "import json,os,datetime; p=os.path.expanduser('~/.pi/agent/evals/guard-rotation.jsonl'); last=None\nfor l in open(p):\n l=l.strip()\n if l: last=json.loads(l)\nprint('rotage', int((datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.fromisoformat(last['ts'].replace('Z','+00:00'))).total_seconds()/86400))" 2>/dev/null || true; ` +
  `python3 -c "import json,os; p=os.path.expanduser('~/.pi/agent/evals/mistake-ledger.jsonl'); d=''\nfor l in open(p) if os.path.exists(p) else []:\n l=l.strip()\n if l: d=json.loads(l).get('date','')\nprint('ledger', d)" 2>/dev/null || true` });
const lines = String(typeof probe === "string" ? probe : (probe && probe.output) || "").split("\n");
const live = new Set(lines.filter((l) => l.startsWith("ok ")).map((l) => l.slice(3)));
const gitDirs = lines.filter((l) => l.startsWith("git ")).map((l) => l.slice(4));
const words = queries.join(" ").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
const leaf = (r) => r.split("/").pop();
const norm = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
const liveProjects = roots.filter((r) => live.has(r)).map((r) => ({ project: byRoot.get(r), root: r }));
const likely = liveProjects.filter((p) => words.some((w) => norm(leaf(p.root)).includes(w))).slice(0, 5);
const unindexed = gitDirs.filter((d) => !byRoot.has(d)).map(leaf);
const graphInfo = graphProject
  ? { graph_project: graphProject, graph_hint: `Use graph tools with project="${graphProject}" FIRST (search_graph, search_code, trace_path) before any grep/read. Then check_index_coverage on evidence paths.` }
  : {
      graph_project: null,
      graph_hint: likely.length
        ? `cwd is not inside an indexed repo. Task words match: ${likely.map((p) => p.project).join(", ")} — pass project=<name> to every graph call (search_graph/search_code/trace_path) before any grep/read.`
        : "cwd is not inside an indexed repo and no task word matched a project. Pick the repo from all_projects (ask the user if ambiguous), then pass project=<name> to every graph call. Do not grep ~ blindly.",
      graph_project_suggested: likely.length === 1 ? likely[0].project : null,
      likely_projects: likely,
      all_projects: liveProjects.map((p) => `${p.project} → ${p.root}`),
    };
if (unindexed.length) graphInfo.unindexed_repos = unindexed.map((n) => `${n} (index_repository ~/orca/projects/${n} before graph use)`);

// Guard-exception expiry sweep (was dead code after `return`, referencing an undefined `result`, until 2026-12-09).
const today = new Date().toISOString().slice(0, 10);
const yml = lines.filter((l) => l.startsWith("yml ")).map((l) => l.slice(4)).join("\n");
const expired = [...yml.matchAll(/- id: (\S+)[\s\S]*?expires: (\S+)/g)].filter((m) => m[2] < today).map((m) => `${m[1]} (expired ${m[2]})`);
if (expired.length) store("expired_exceptions", expired);
const rotLine = lines.find((l) => l.startsWith("rotage "));
const rotAge = rotLine ? parseInt(rotLine.split(" ")[1], 10) : null;
if (rotAge !== null && rotAge > 35) store("guard_rotation_stale", rotAge);
// Learning catch-up: if today's ledger date is missing, run the daily loop once.
const ledLine = lines.find((l) => l.startsWith("ledger "));
const ledDate = ledLine ? ledLine.slice(7).trim() : "";
let learned = null;
if (ledDate !== today) {
  try {
    const lr = await tools.bash({ command: "bash $HOME/.pi/agent/bin/daily-learn.sh", timeout: 60 });
    learned = String(typeof lr === "string" ? lr : (lr && lr.output) || "").split("\n").slice(0, 3).join(" | ");
  } catch (e) { learned = "ERR " + (e?.message ?? e); }
  store("learning_stale", { last_ledger_date: ledDate || null, caught_up: learned });
}

store("session_start", {
  queries,
  cwd,
  at: new Date().toISOString(),
  graph_project: graphProject,
});

// Delta overlay: the graph indexes the repo root (master state), not this
// worktree's uncommitted changes. detect_changes maps the local delta so the
// session knows exactly which paths the graph does NOT cover — those get
// grep/read locally; everything else is findable in the graph with zero
// re-discovery. Cheap: one call, bounded output.
const cut = (s, n) => String(s).slice(0, n);
const errOf = (r) => `ERR ${r.reason?.message ?? r.value}`;
// v2.4 memory humility fix (2026-12-05): retrieval must not depend on whether
// some past session happened to `cat` the state files — seed them deterministically.
// ctx_index is idempotent and cheap; failures are advisory.
const STATE_FILES = [
  "CONSTITUTION.md", "CONFIG-harness.json", "HANDOFF-self-calibrating.md",
  "ruling-queue.md", "guard-exceptions.yml",
];
const indexed = [];
for (const f of STATE_FILES) {
  try {
    const r = await tools.ctx_index({ path: `~/.pi/agent/${f}`, source: `agent-state-${f}` });
    indexed.push(`${f}: ${String(r).split(",")[0]}`);
  } catch { /* file may not exist yet */ }
}
let delta = null;
if (graphProject) {
  try {
    const ch = await tools.detect_changes({ project: graphProject, limit: 10 });
    const chStr = String(ch);
    const isCut = chStr.startsWith("Cut, ");
    const hasDelta = !isCut && !/no changes|no git diff|unchanged|clean/i.test(chStr.slice(0, 400));
    delta = isCut ? {
      has_delta: null,
      summary: cut(chStr, 160),
      hint: "detect_changes output was over the 4KB tool-output limit and swapped for a pointer. Run detect_changes yourself with limit 5 to see the local delta.",
    } : {
      has_delta: hasDelta,
      summary: cut(chStr, 1200),
      hint: hasDelta
        ? "The graph covers master; the paths above are your local delta — grep/read ONLY those locally. Everything else: graph tools with project=" + graphProject + "."
        : "Worktree matches the indexed master — the graph covers everything; no local grep needed.",
    };
  } catch (e) {
    delta = { has_delta: null, summary: "detect_changes failed: " + (e?.message ?? e) };
  }
}
const out = {
  cwd,
  ...graphInfo,
  ...(failed.length ? { degraded: failed, degraded_note: `${failed.join(", ")} failed — treat anything they would have told you as UNKNOWN, not as empty.` } : {}),
  discovery_contract: [
    "1. Cite only paths/symbols a tool result showed you this session; otherwise say 'unverified'.",
    "2. Graph first: search_graph/search_code/trace_path with the project above (keep limit<=12: any tool result over 4 KB is swapped for a `Cut, N B.` line — read it back with ctx_search({queries:[\"\"], source:\"sXX\"})). Grep/read of code is BLOCKED until one graph call is made.",
    "3. Empty result = say 'not found' and name what you searched. Never fill the gap from memory.",
    "4. A grounding guard checks every file path (and :line) you cite at turn end and sends you back if one does not exist.",
  ],
  delta,
  memory_seed: indexed,  // v2.4: deterministic state-file seeding (memory humility)
  resume: resume.status === "fulfilled" ? cut(resume.value, 1200) : errOf(resume),
  search_hits: search.status === "fulfilled" ? cut(search.value, 2500) : errOf(search),
  wall_ms: Date.now() - t0,
  ...(expired.length ? { expired_exceptions: expired, note: "guard exceptions expired — renew or drop via ruling before relying on them" } : {}),
  ...(rotAge !== null && rotAge > 35 ? { guard_rotation_stale_days: rotAge, rotation_note: "guard rotation is >35d old — run run_saved_script(guard_rotation)" } : {}),
  ...(learned ? { learning_catch_up: { last_ledger_date: ledDate || null, result: learned } } : {}),
};
// context-mode swaps any tool result over 4096 B for a "Cut, N B. Call ctx_search…"
// pointer, which breaks the one-call session-start contract. Trim the variable
// blocks until the serialized payload fits under the threshold.
const BUDGET = 3800;
const size = () => JSON.stringify(out).length;
for (const k of ["search_hits", "resume", "delta"]) {
  if (size() <= BUDGET) break;
  const over = size() - BUDGET + 40;
  if (k === "delta") {
    if (out.delta && typeof out.delta.summary === "string") out.delta.summary = out.delta.summary.slice(0, Math.max(200, out.delta.summary.length - over));
  } else if (typeof out[k] === "string") {
    out[k] = out[k].slice(0, Math.max(200, out[k].length - over));
  }
}
// Still over: the project lists grow with the number of indexed repos on any
// machine, so trim them too — otherwise a large project list re-triggers the cut.
for (const k of ["all_projects", "likely_projects", "unindexed_repos"]) {
  if (size() <= BUDGET) break;
  const arr = out[k];
  if (!Array.isArray(arr)) continue;
  while (arr.length && size() > BUDGET) arr.pop();
  if (size() > BUDGET) delete out[k];
}
if (size() > BUDGET && Array.isArray(out.discovery_contract)) {
  out.discovery_contract = [out.discovery_contract[0], "…full contract: codebase-memory skill."];
}
return out;

