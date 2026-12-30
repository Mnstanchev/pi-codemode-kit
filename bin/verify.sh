#!/usr/bin/env bash
# verify.sh — single verification gate for the kit: typecheck + unit tests + doctor.
# Usage: bin/verify.sh
set -uo pipefail
KIT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$KIT"
fail=0

if [ ! -d "$KIT/node_modules" ]; then (cd "$KIT" && npm install --silent) || echo "npm install failed — typecheck will fail"; fi
echo "== typecheck"
bash "$KIT/bin/typecheck.sh" || fail=1

# installed harness extensions (incl. user-machine extras not shipped in the kit) go through the same checker
echo "== typecheck installed extensions"
if compgen -G "$HOME/.pi/agent/extensions/*.ts" > /dev/null; then
  bash "$KIT/bin/typecheck.sh" "$HOME/.pi/agent/extensions"/*.ts || fail=1
fi

echo "== unit tests"
export REAL_HOME="$HOME"   # sandbox below rewrites HOME; the smoke test needs the real extensions dir
pass=0; failn=0
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
# tests run against a sandbox HOME so decision-store / steer-errors / ledger writes never touch the real ~/.pi/agent
mkdir -p "$TMP/home/.pi/agent/skills/code-mode-saved/scripts"; cp "${HOME}/.pi/agent/CONFIG-harness.json" "$TMP/home/.pi/agent/" 2>/dev/null || true
for t in "$KIT"/tests/test-*.mjs; do
  if HOME="$TMP/home" node --experimental-strip-types "$t" >"$TMP/out" 2>&1; then
    pass=$((pass+1))
  else
    failn=$((failn+1)); fail=1
    echo "FAIL $(basename "$t"): $(grep -m1 -E 'AssertionError|Error' "$TMP/out" | head -c 120)"
  fi
done
echo "tests: $pass passed, $failn failed"

echo "== deploy drift"
bash "$KIT/bin/deploy-drift.sh" || true

echo "== evals (quick)"
bash "$KIT/bin/evals.sh" || fail=1

echo "== doctor"
bash "$KIT/bin/code-mode-doctor" >"$TMP/doctor" 2>&1 || true
grep -E "FAIL|WARN" "$TMP/doctor" || true
if grep -q "^FAIL" "$TMP/doctor"; then fail=1; fi
echo "doctor: $(grep -c '^OK' "$TMP/doctor") OK, $(grep -c '^FAIL' "$TMP/doctor") FAIL"

[ "$fail" -eq 0 ] && echo "verify: PASS" || echo "verify: FAIL"
exit "$fail"
