#!/usr/bin/env bash
# scheduled-run.sh <script> [args-json] [<script> [args-json] ...] — batch saved scripts
# in ONE headless session (B2: the system-prompt/AGENTS/skills fixed cost is paid once,
# not once per script — the old one-session-per-script form wasted that on every run).
# Usage: scheduled-run.sh fleet-ping '{}' ns-brief-prefetch ; args default to {}.
# Results append to ~/.pi/codemode-savings/scheduled.log
set -euo pipefail
LOG="$HOME/.pi/codemode-savings/scheduled.log"
[ $# -gt 0 ] || { echo "usage: scheduled-run.sh <script> [args-json] [<script> [args-json] ...]" >&2; exit 1; }

PAIRS=()
while [ $# -gt 0 ]; do
  PAIRS+=("$1"); shift
  if [ $# -gt 0 ] && [[ "${1:-}" == \{* ]]; then PAIRS+=("$1"); shift; else PAIRS+=('{}'); fi
done

PROMPT="Run the saved scripts below IN ONE turn, in order, using the run_saved_script tool. After each run print exactly one line: '<name>: <one-line summary of its return value>'. Do not paste full payloads.
$(for ((i=0; i<${#PAIRS[@]}; i+=2)); do printf '%d) name="%s", args=%s\n' "$(( i / 2 + 1 ))" "${PAIRS[$i]}" "${PAIRS[$((i+1))]}"; done)"

# item 33 CORRECTED (2026-11-29): OpenRouter :batch models (e.g.
# z-ai/glm-5.3-flash:batch) go through a batch ADAPTER that does NOT serve
# chat/completions — a chat agent gets a 404/zero-token response. Verified
# live: 2 zero-token rows. Batch routing needs OpenRouter's batch API
# (async submit/poll) — a future integration, NOT a --model flag. Until then
# BATCH=1 is rejected loudly instead of silently failing.
if [ "${BATCH:-0}" = "1" ]; then
  echo "BATCH=1 refused: OpenRouter :batch models cannot serve chat/completions (verified zero-token 2026-11-29). Use the batch API integration instead." >&2
  exit 3
fi
MODEL="${BATCH_MODEL:-}"
MODEL_FLAG=""
[ -n "$MODEL" ] && MODEL_FLAG="--model $MODEL"
OUT=$(cd /tmp && timeout 600 pi --print $MODEL_FLAG -e "$HOME/.pi/agent/extensions/saved-runner.ts" "$PROMPT" 2>/dev/null | tail -20)
echo "[$(date -u +%FT%TZ)] batch: ${PAIRS[*]}" >> "$LOG"
echo "$OUT" >> "$LOG"
echo "$OUT"
