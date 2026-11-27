#!/usr/bin/env bash
# scheduled-run.sh <script-name> [args-json] — run a saved script headlessly, log the result.
# NOTE: relies on pi's defaultModel. If your default model hangs (e.g. a broken local Ollama
# model), every run wedges until `timeout 240` kills it — verify with `pi --print 'hi'` first,
# or pin --model here.
# Usage: scheduled-run.sh fleet-ping '{}' ; results append to ~/.pi/codemode-savings/scheduled.log
set -euo pipefail
NAME="${1:?script name required}"; ARGS="${2:-{}}"
LOG="$HOME/.pi/codemode-savings/scheduled.log"
OUT=$(cd /tmp && timeout 240 pi --print -e "$HOME/.pi/agent/extensions/saved-runner.ts" "Use run_saved_script: name=\"$NAME\", args=$ARGS. Print only the return value." 2>/dev/null | tail -5)
echo "[$(date -u +%FT%TZ)] $NAME $ARGS" >> "$LOG"
echo "$OUT" >> "$LOG"
echo "$OUT"
