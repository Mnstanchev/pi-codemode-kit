// project-brief — ONE call: everything an agent otherwise burns turns
// discovering. Parallel fan-out INSIDE the script (never through the model):
// git state, graph status, live stack + health, env var NAMES, DBs, handoff
// head, test cmds. 2026-12-07 evidence: sessions spent 9+ greps, 10+ docker
// probes, repeated HANDOFF re-reads to assemble what this returns once.
// Env: NAMES ONLY — values may hold secrets (R-004); agents must not read .env.
// Graph: list_projects (compact) — index_status is 25KB and the runner caps
// nested tool output, so its counts are not retrievable in-script.
// ARGS: { root?: "<project root; default example-app.bg>", ctx?: "Staging" }
// @tools: ctx_execute, mcp__codebase_memory_mcp
const root = ARGS.root || "~/orca/projects/example-app.bg";
const dockerCtx = ARGS.ctx || "Staging";
const proj = root.split("/").filter(Boolean).slice(-2).join("-");
const PGU = "\u0024{POSTGRES_USER:-postgres}"; // literal ${...} for the shell, kept out of source
const code = [
  "cd " + root + " || exit 1",
  "(git branch --show-current; git log --oneline -3; echo \"dirty: $(git status --porcelain | wc -l | tr -d ' ') files\") &",
  "(head -12 HANDOFF.md 2>/dev/null || echo \"no HANDOFF.md\") &",
  "(grep -m1 -E '\"test\"|\"build\"' package.json 2>/dev/null; ls Makefile justfile 2>/dev/null) &",
  "docker --context " + dockerCtx + " ps --format '{{.Names}}|{{.Ports}}' 2>/dev/null | grep -v buildkit | sort &",
  "(for c in $(docker --context " + dockerCtx + " ps --format '{{.Names}}' 2>/dev/null | grep '^example-app-'); do h=$(docker --context " + dockerCtx + " inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $c 2>/dev/null); echo \"$c=$h\"; done) &",
  "(for p in $(docker --context " + dockerCtx + " ps --format '{{.Ports}}' 2>/dev/null | grep -o '0.0.0.0:[0-9]*' | cut -d: -f2 | sort -un); do echo \"port $p -> $(curl -s -o /dev/null -w '%{http_code}' --max-time 2 http://localhost:$p/ 2>/dev/null)\"; done) &",
  "(docker --context " + dockerCtx + " exec example-app-postgres-1 pg_isready -q 2>/dev/null && echo 'pg=ready' || echo 'pg=DOWN') &",
  "(docker --context " + dockerCtx + " exec example-app-warehouse-1 sh -c 'env | cut -d= -f1 | sort | tr \"\\n\" \" \"' 2>/dev/null | cut -c1-250; echo) &",
  "for db in $(docker --context " + dockerCtx + " ps --format '{{.Names}}' 2>/dev/null | grep -i postgres); do echo \"[$db]\"; docker --context " + dockerCtx + " exec $db sh -c 'psql -U \"" + PGU + "\" -tAc \"SELECT datname FROM pg_database WHERE NOT datistemplate\"' 2>/dev/null | tr '\\n' ' '; echo; done &",
  "wait",
].join("\n");
const r = await tools.ctx_execute({
  language: "shell", code, timeoutMs: 60000,
  intent: "one-call project brief: git, handoff, build cmds, stack+health+ports, env names, DBs",
});
let out = String(r);
out += "\n== graph ==\nindexed project: " + proj + " — structure questions: search_graph / get_code_snippet / search_code (session-start prints the graph hint; index_status is too big for in-script retrieval)";
return out.split("\n").slice(0, 40).join("\n").slice(0, 1900);
