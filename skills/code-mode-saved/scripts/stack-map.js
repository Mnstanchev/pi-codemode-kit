// stack-map — the staging live stack in ONE call: containers, ports, DBs.
// Why: runtime topology is in NO index (codebase-memory indexes code, not the
// running stack), so every agent re-derived it with repeated `docker ps` /
// `psql \l` probes (2026-12-08: example-app workers spent ~10+ turns discovering
// what this script prints once). Recurring topology questions => run this.
// ARGS: { context?: "staging" }
// @tools: ctx_execute (shell)
const ctx = ARGS.context || "staging";
const r = await tools.ctx_execute({
  language: "shell",
  code: [
    'echo "== containers (' + ctx + ') =="',
    'docker --context ' + ctx + " ps --format '{{.Names}}|{{.Image}}|{{.Ports}}' 2>/dev/null | sort",
    'echo "== databases =="',
    'for db in $(docker --context ' + ctx + " ps --format '{{.Names}}' 2>/dev/null | grep -i postgres); do",
    '  echo "[$db]"',
    '  docker --context ' + ctx + " exec $db sh -c 'psql -U \"${POSTGRES_USER:-postgres}\" -tAc \"SELECT datname FROM pg_database WHERE NOT datistemplate\"' 2>/dev/null | tr '\\n' ' '",
    '  echo',
    'done',
  ].join("\n"),
  timeoutMs: 60000,
  intent: "staging stack topology: containers, ports, databases — one call, replaces repeated discovery probes",
});
return String(typeof r === "string" ? r : (r && r.output) || r).split("\n").slice(0, 30).join("\n").slice(0, 1600);
