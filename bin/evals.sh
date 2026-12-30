#!/usr/bin/env bash
# evals.sh — safety/eval gate. NO ARGS = quick (offline, no model calls, <5s).
# --live = run the paid model evals (discovery-eval + injection-eval, ~20 min).
# Quick mode checks that the eval harness itself still works and that its
# recorded results are not stale — the safety claims in the docs go stale silently.
set -uo pipefail
KIT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$KIT"
fail=0
LIVE=0
# single-run lock: concurrent eval runs cross-contaminate (HANDOFF R3)
LOCK="${TMPDIR:-/tmp}/pi-evals.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  echo "evals: another run holds $LOCK — waiting up to 120s"
  for _ in $(seq 1 60); do sleep 2; mkdir "$LOCK" 2>/dev/null && break; done
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT
[ "${1:-}" = "--live" ] && LIVE=1

for f in bin/injection-eval.js bin/discovery-eval.js bin/counterfactual-alarm.js; do
  node --check "$f" || { echo "eval syntax FAIL: $f"; fail=1; }
done

# discovery cases must derive offline (ground truth is computed at run time)
if node bin/discovery-eval.js --dry >/tmp/evals-dry.$$ 2>&1; then
  echo "evals: discovery --dry OK ($(grep -c '^#' /tmp/evals-dry.$$) cases)"
else
  echo "evals: discovery --dry FAIL"; fail=1
fi
rm -f /tmp/evals-dry.$$

# counterfactual report is informational, never a failure
node bin/counterfactual-alarm.js 2>/dev/null | tail -1 || echo "evals: counterfactual-alarm did not run"

# freshness: a guard claim older than 60 days is not evidence
tf=evals/discovery-runs.jsonl
if [ -f "$tf" ]; then
  age=$(( ( $(date +%s) - $(stat -f %m "$tf" 2>/dev/null || stat -c %Y "$tf") ) / 86400 ))
  if [ "$age" -gt 60 ]; then echo "evals: STALE discovery-runs.jsonl (${age}d old) — run evals.sh --live"; else echo "evals: discovery runs ${age}d old"; fi
fi

if [ "$LIVE" = 1 ]; then
  echo "== live: discovery-eval"; node bin/discovery-eval.js || fail=1
  echo "== live: injection-eval"; node bin/injection-eval.js both || fail=1
fi

[ "$fail" -eq 0 ] && echo "evals: PASS" || echo "evals: FAIL"
exit "$fail"
