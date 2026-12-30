#!/usr/bin/env bash
# proof-gate.sh — enforce fail-before / pass-after for a promoted rule or fix.
# Usage: proof-gate.sh <before-cmd> <after-cmd>
# Exit 0 only when before fails and after passes. Records the result line.
set -uo pipefail
BEFORE="$1"; AFTER="$2"
if bash -c "$BEFORE" >/dev/null 2>&1; then
  echo "proof-gate: FAIL — before-command passed; there is nothing to fix"; exit 1
fi
if ! bash -c "$AFTER" >/dev/null 2>&1; then
  echo "proof-gate: FAIL — after-command did not pass"; exit 1
fi
echo "proof-gate: PASS — fails before, passes after"
exit 0
