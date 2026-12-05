// @description Session-start hard gate in ONE call: ctx_resume + ctx_search (task as queries) + nearest codebase-memory project check, results stored via store("session_start"). Satisfies the discovery-gate (discovery-gate.ts recognizes this script by name). ARGS: {queries?: string[]}
// @requires ctx_resume, ctx_search, list_projects, bash
const queries = Array.isArray(ARGS.queries) && ARGS.queries.length ? ARGS.queries : ["current task context"];
const t0 = Date.now();
const [resume, search, projects] = await Promise.allSettled([
  tools.ctx_resume({}),
  tools.ctx_search({ queries, scope: "project" }),
  tools.list_projects({}),
]);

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
        if (root.endsWith("/" + c) || name === "Users-stanchito-" + c || name.endsWith("-" + c)) return p.name;
      }
    }
  } catch { /* fall through */ }
  return null;
}

// QuickJS sandbox has no `process` — resolve cwd via bash pwd
const pwdRes = await tools.bash({ command: "pwd", timeout: 10 });
const cwd = String(typeof pwdRes === "string" ? pwdRes : (pwdRes && pwdRes.output) || "").trim();
const graphProject = projects.status === "fulfilled" ? resolveGraphProject(String(projects.value), cwd) : null;
const graphInfo = graphProject
  ? { graph_project: graphProject, graph_hint: `Use graph tools with project="${graphProject}" FIRST (search_graph, search_code, trace_path) before any grep/read. Then check_index_coverage on evidence paths.` }
  : { graph_project: null, graph_hint: "NO indexed graph covers this cwd — grep is the fallback. If this repo should be indexed, run index_repository." };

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
    const r = await tools.ctx_index({ path: `/Users/stanchito/.pi/agent/${f}`, source: `agent-state-${f}` });
    indexed.push(`${f}: ${String(r).split(",")[0]}`);
  } catch { /* file may not exist yet */ }
}
let delta = null;
if (graphProject) {
  try {
    const ch = await tools.detect_changes({ project: graphProject, limit: 10 });
    const chStr = String(ch);
    const hasDelta = !/no changes|no git diff|unchanged|clean/i.test(chStr.slice(0, 400));
    delta = {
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
return {
  cwd,
  ...graphInfo,
  delta,
  memory_seed: indexed,  // v2.4: deterministic state-file seeding (memory humility)
  resume: resume.status === "fulfilled" ? cut(resume.value, 1200) : errOf(resume),
  search_hits: search.status === "fulfilled" ? cut(search.value, 2500) : errOf(search),
  wall_ms: Date.now() - t0,
};

// Item 45: guard-exception expiry sweep — exceptions must not quietly become
// permanent. Reads ~/.pi/agent/guard-exceptions.yml; expired entries surface
// in the session-start return as renewal prompts.
let expired = [];
try {
  // codemode sandbox has no fs — read via ctx_execute
  const regRaw = await tools.ctx_execute({ language: "shell", code: `cat ~/.pi/agent/guard-exceptions.yml 2>/dev/null || true`, timeoutMs: 10000 });
  const reg = String(regRaw);
  const today = new Date().toISOString().slice(0, 10);
  for (const m of reg.matchAll(/- id: (\S+)[\s\S]*?expires: (\S+)/g)) {
    if (m[2] < today) expired.push(`${m[1]} (expired ${m[2]})`);
  }
} catch {}
if (expired.length) {
  store("expired_exceptions", expired);
  result.expired_exceptions = expired;
  result.note = "guard exceptions expired — renew or drop via ruling before relying on them";
}
