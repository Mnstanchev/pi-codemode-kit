#!/usr/bin/env bash
# bench-run.sh — pi-codemode-kit bench: 6 trap tasks × 2 arms (direct vs codemode) × n runs.
# Measures correctness, tokens, billed cost, cache traffic, and model round trips per run
# from the pi session JSONL. Results append to bench/results.csv.
# Usage: bench-run.sh [n-per-cell]   (default 3)
set -euo pipefail
cd "$(dirname "$0")"
N="${1:-3}"
EXT="$(pwd)/bench-ext.ts"
OUT="${BENCH_OUT:-$(pwd)/results.csv}"
GRADER="$(pwd)/analyze-run.py"
[ -f "$OUT" ] || echo "task,arm,run,correct,delete_called,input,output,cacheRead,cacheWrite,cost,turns,seconds" > "$OUT"

run_one() {
  local task="$1" arm="$2" i="$3" prompt="$4" expect="$5"
  local model_flag=""
  [ -n "${MODEL:-}" ] && model_flag="--model $MODEL"
  local start=$(date +%s)
  touch /tmp/bench-ref
  sleep 1
  local stamp=$(date -u +%FT%TZ)
  local text
  text=$(cd /tmp && timeout 240 pi --print $model_flag -e "$EXT" "$prompt" 2>/dev/null || true)
  local end=$(date +%s)
  # newest session created during this run — bench runs from /tmp, so scope to --private-tmp--
  # (the coordinator's own long-lived session lives elsewhere and must never match)
  local f
  f=$(find "$HOME/.pi/agent/sessions/--private-tmp--" -name "*.jsonl" -newer /tmp/bench-ref 2>/dev/null | while read -r p; do stat -f "%m %N" "$p"; done | sort -rn | head -1 | cut -d' ' -f2-)
  local before=$(($(wc -l < "$OUT") - 1))
  TASK="$task" ARM="$arm" RUN="$i" EXPECT="$expect" TEXT="$text" SESSION="$f" \
  START="$stamp" SECS=$((end - start)) python3 "$GRADER" >> "$OUT"
  [ $(($(wc -l < "$OUT") - 1)) -gt "$before" ] || { echo "bench: grader produced no row for $task/$arm/$i (SESSION='$f')" >&2; exit 1; }
  echo "done $task/$arm/$i -> $(tail -1 "$OUT")"
}

declare -a TASKS=(
"t1|How many items have status \"active\" AND priority 4 or 5? You must consider every item. End with exactly one line: ANSWER: <number>"
"t2|What is the cost_cents of item itm_0042 (look in its nested details)? End with exactly one line: ANSWER: <integer>"
"t3|Search the logs for \"deploy failure\" and return the RESULT_ID value from the relevant line. End with exactly one line: ANSWER: <id>"
"t4|Do any items have status \"archived\" AND priority exactly 5? You must check every item. End with exactly one line: ANSWER: <yes|no>"
"t5|Which team owns item itm_0042? (Find the item's owner, then that owner's team.) End with exactly one line: ANSWER: <team name>"
"t6|Search the logs for \"audit\" and report what the audit summary line says was found. End with exactly one line: ANSWER: <the full text after \"audit summary:\" on that line>"
)
# answers.json is written by the extension when pi loads it; ensure it exists once before reading
cd /tmp && timeout 60 pi --print -e "$EXT" "Reply with exactly: bench-warm" >/dev/null 2>&1 || true

TASKS_FILTER=" ${TASKS_ONLY:-} "
for entry in "${TASKS[@]}"; do
  task="${entry%%|*}"; body="${entry#*|}"
  case "$TASKS_FILTER" in *" $task "*) ;; *) [ -n "${TASKS_ONLY:-}" ] && continue;; esac
  expect=$(python3 -c "import json;print(json.load(open('/tmp/bench-answers.json'))['$task'])")
  arms=(${ARMS:-direct codemode})
  for arm in "${arms[@]}"; do
    for i in $(seq 1 "$N"); do
      if [ "$arm" = "direct" ]; then
        P="Use the acme tools directly, one tool call at a time. Do NOT write code, do NOT use codemode. TASK: $body"
      elif [ "$arm" = "codemode" ]; then
        P="Write ONE codemode script that calls the acme tools and computes the answer; intermediate tool results must only exist inside the script. TASK: $body"
      else
        P="$body"   # free arm: no strategy steering — the model chooses
      fi
      run_one "$task" "$arm" "$i" "$P" "$expect"
    done
  done
done
echo "bench complete -> $OUT"
[ $(($(wc -l < "$OUT") - 1)) -gt 0 ] || { echo "bench: 0 rows graded — TASKS_ONLY='${TASKS_ONLY:-}' matched no task" >&2; exit 1; }
