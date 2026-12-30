// @description Re-index a repo into the codebase-memory graph (run after every
// merge to master so the graph reflects committed state), or deep-index a
// worktree when a task is structural (new modules/routes). Coordinators call
// this after each merge; the worker cleanup step deletes any wt-<name> project
// it created via delete_project. ARGS: { repo_path, name?, mode? ("full"|"incremental") }
// @requires index_repository, ctx_execute
const repoPath = ARGS.repo_path;
if (!repoPath) return "ERR: pass repo_path";
const opts = { repo_path: repoPath, mode: ARGS.mode || "full" };
if (ARGS.name) opts.name = ARGS.name;
const r = await tools.index_repository(opts);
// freshness stamp (2026-12-30): record indexed HEAD so graph answers can prove they are current
try {
  const key = (ARGS.name || repoPath.split("/").filter(Boolean).pop() || "repo").replace(/[^A-Za-z0-9_.-]/g, "_");
  await tools.ctx_execute({ language: "shell", timeoutMs: 10000, code:
    "mkdir -p ~/.pi/agent/graph-index && cd " + JSON.stringify(repoPath) +
    " && printf '%s %s\\n' \"$(git rev-parse --short HEAD 2>/dev/null || echo none)\" \"$(date -u +%FT%TZ)\" > ~/.pi/agent/graph-index/" + key + ".stamp" });
} catch {}
return String(r).slice(0, 1500);
