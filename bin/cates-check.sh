#!/usr/bin/env bash
# cates-check — weekly config hygiene gate (2026-11-29 item 21): run Microsoft's
# CATES analyzer (Coding Agent Token Economics Standard) against the live pi
# agent dir, plus the tool-prune report. Clones+builds on first run into
# ~/.cache/cates. Exit 1 if score < threshold (default 78 until the security
# findings land, then raise to 80).
set -euo pipefail
DEST="${HOME}/.cache/cates"
THRESHOLD="${1:-78}"
if [ ! -x "$DEST/dist/cli/index.js" ]; then
  echo "cates-check: first run — cloning+building microsoft/cates"
  rm -rf "$DEST"
  git clone -q --depth 1 https://github.com/microsoft/cates.git "$DEST"
  (cd "$DEST" && npm ci --silent && npm run build --silent)
fi
SCORE_LINE=$(node "$DEST/dist/cli/index.js" "$HOME/.pi/agent" 2>/dev/null | grep -m1 "Overall Score" || true)
echo "CATES: $SCORE_LINE"
SCORE=$(echo "$SCORE_LINE" | grep -oE '[0-9]+/100' | cut -d/ -f1 || echo 0)
echo "threshold=$THRESHOLD"
[ "$SCORE" -ge "$THRESHOLD" ] || { echo "CATES GATE FAIL"; exit 1; }
node "$HOME/pi-codemode-kit/bin/tool-prune-report.js" 30 || true
