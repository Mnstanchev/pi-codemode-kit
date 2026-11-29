// @description Re-index a repo into the codebase-memory graph (run after every
// merge to master so the graph reflects committed state), or deep-index a
// worktree when a task is structural (new modules/routes). Coordinators call
// this after each merge; the worker cleanup step deletes any wt-<name> project
// it created via delete_project. ARGS: { repo_path, name?, mode? ("full"|"incremental") }
// @requires index_repository
const repoPath = ARGS.repo_path;
if (!repoPath) return "ERR: pass repo_path";
const opts = { repo_path: repoPath, mode: ARGS.mode || "full" };
if (ARGS.name) opts.name = ARGS.name;
const r = await tools.index_repository(opts);
return String(r).slice(0, 1500);
