// pz-verify — example-app pricing verification, ONE call (gap analysis +
// composite-eligibility + final counts). Replaces the ~40 one-question-per-turn
// probes that cost 5× in tokens (2026-12-08: 49 turns / $0.088 for what this
// script answers in 1 turn). Source probes: /tmp/pz-gap-analysis.cjs,
// /tmp/pz-comp-eligible.cjs (worker-built, verified 2026-12-08).
// ARGS: { importId?: "<import id; default = latest>" }
// @tools: ctx_execute (shell)
const code = `
for f in /tmp/pz-gap-analysis.cjs /tmp/pz-comp-eligible.cjs; do
  [ -f "$f" ] && { echo "## $f"; node "$f" 2>&1 | tail -5; } || echo "MISSING $f"
done
echo "## final counts"
docker --context staging exec example-app-postgres-1 psql -U example-app -d example_db -tAc "
SELECT 'live_products='||count(*) FROM warehouse.products WHERE code ~ '^[0-9]+$' AND NOT deleted;
SELECT 'priced='||count(*) FROM warehouse.products WHERE code ~ '^[0-9]+$' AND NOT deleted AND price > 0;
SELECT 'zero_priced='||count(*) FROM warehouse.products WHERE code ~ '^[0-9]+$' AND NOT deleted AND price = 0;" 2>&1
`;
const r = await tools.ctx_execute({
  language: "shell", code,
  timeoutMs: 120000,
  intent: "example-app pricing verification: gaps, composite eligibility, final counts",
});
return r;
