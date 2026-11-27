#!/usr/bin/env bash
# weekly-baseline.sh — snapshot + diff of the Code Mode cost story. Run weekly (launchd/cron/orca automation).
set -euo pipefail
OUT="$HOME/.pi/codemode-savings/snapshots"
mkdir -p "$OUT"
WEEK=$(date +%G-W%V)
SNAP="$OUT/$WEEK.txt"
~/.pi/agent/bin/code-mode-doctor > "$SNAP" 2>&1 || true
PREV=$(ls -t "$OUT" | grep -v "^$WEEK" | head -1 || true)
echo "=== Code Mode weekly report — $WEEK ==="
if [ -n "${PREV:-}" ]; then
  echo "--- vs $PREV ---"
  diff -u "$OUT/$PREV" "$SNAP" | grep -E "^[+-] (example-app|Example|example|example-client|user|script calls|kept out|runner savings)" | head -20 || echo "(no meaningful delta)"
else
  echo "first snapshot — baseline stored. Compare next week."
fi
echo "full snapshot: $SNAP"
