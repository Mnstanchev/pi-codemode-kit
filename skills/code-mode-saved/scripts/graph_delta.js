// @description Mid-session delta refresh: re-runs detect_changes for the graph
// project covering the cwd and returns an updated overlay (which paths the
// graph does NOT cover). Call after structural changes (new modules, routes,
// major file moves) so the graph-first rule stays accurate all session.
// If the delta is too large (>20 paths), deep-index the worktree instead
// (reindex_repo with name="wt-<worktree-name>").
// @requires list_projects, detect_changes, bash
const lp = await tools.list_projects({});
const pwd = await tools.bash({ command: "pwd", timeout: 10 });
const cwd = String(typeof pwd === "string" ? pwd : (pwd && pwd.output) || "").trim();

function resolveGraphProject(listStr, cwd) {
  try {
    const list = JSON.parse(listStr);
    const items = Array.isArray(list) ? list : list.projects || [];
    const segs = cwd.split("/").filter(Boolean);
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

const graphProject = resolveGraphProject(String(lp), cwd);
if (!graphProject) {
  return { graph_project: null, hint: "NO indexed graph covers this cwd — grep is the fallback." };
}
const ch = await tools.detect_changes({ project: graphProject, limit: 30 });
const chStr = String(ch);
const hasDelta = !/no changes|no git diff|unchanged|clean/i.test(chStr.slice(0, 400));
const tooBig = /(\d{2,})\s+(files|paths|changes)/i.test(chStr) && !/^\s*[0-9]\s|(\s[0-9]?\s)/i.test(chStr.slice(0, 200));
return {
  graph_project: graphProject,
  has_delta: hasDelta,
  delta: chStr.slice(0, 1500),
  action: hasDelta
    ? (tooBig
      ? "Delta is large — deep-index this worktree: run_saved_script(name='reindex_repo', args={repo_path: cwd, name: 'wt-' + <worktree-name>}). Remember delete_project on cleanup."
      : "Graph covers master; grep ONLY the delta paths above locally. Everything else: graph tools with project=" + graphProject + ".")
    : "Worktree matches indexed master — graph covers everything; no local grep needed.",
};
