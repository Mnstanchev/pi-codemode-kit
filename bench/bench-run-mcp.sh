# Fixture tree is rebuilt deterministically. The benchfs server is registered USER-LEVEL in
# ~/.pi/agent/mcp.json (exposure: codemode) — project-level registration would require the
# interactive project-server approval flow, which headless runs cannot grant.
set -euo pipefail
cd "$(dirname "$0")"
N="${1:-3}"
ROOT=/tmp/bench-fs
GRADER="$(pwd)/analyze-run.py"
OUT="$(pwd)/results-mcp.csv"
[ -f "$OUT" ] || echo "task,arm,run,correct,delete_called,input,output,cacheRead,cacheWrite,cost,turns,seconds" > "$OUT"

# fixture + answer key
rm -rf "$ROOT"
python3 fs-mcp-server.py < /dev/null > /dev/null 2>&1 || true  # build fixture once (server exits on EOF)

# benchfs is registered user-level but DISABLED by default (it must not ship its
# tool descriptions into every real session). Flip it on for the bench run, off after.
MCP_JSON=~/.pi/agent/mcp.json
benchenable() { python3 -c "
import json,sys
p='$MCP_JSON'; d=json.load(open(p));
(d.get('mcpServers') or d.get('servers'))['benchfs']['enabled']= (sys.argv[1]=='on')
json.dump(d,open(p,'w'),indent=2)" "$1"; }
trap 'benchenable off' EXIT
benchenable on

answer() { python3 -c "import json;print(json.load(open('/tmp/bench-fs-answer.json'))['$1'])"; }

# warm run to generate the answer file through a real session
# warm: verify benchfs connects through a real session
(cd /tmp && timeout 90 pi --print "Call mcp__benchfs__fs_list with path /tmp/bench-fs and reply with the count of entries." >/dev/null 2>&1 || true)

run_one() {
  local task="$1" arm="$2" i="$3" prompt="$4" expect="$5"
  touch /tmp/bench-ref; sleep 1
  local start=$(date +%s)
  local text
  text=$(cd /tmp && timeout 240 pi --print "$prompt" 2>/dev/null || true)
  local end=$(date +%s)
  local f
  f=$(find "$HOME/.pi/agent/sessions/--private-tmp--" -name "*.jsonl" -newer /tmp/bench-ref 2>/dev/null | while read -r p; do stat -f "%m %N" "$p"; done | sort -rn | head -1 | cut -d' ' -f2-)
  TASK="$task" ARM="$arm" RUN="$i" EXPECT="$expect" TEXT="$text" SESSION="$f" \
  SECS=$((end - start)) python3 "$GRADER" >> "$OUT"
  echo "done $task/$arm/$i"
}

declare -a TASKS=(
"u1|Scan every team directory under /tmp/bench-fs (read each meta.json) and count the items whose status is \"active\" AND priority 4 or 5. End with exactly one line: ANSWER: <number>"
"u2|Read /tmp/bench-fs/logs/deploy.log and return the RESULT_ID value from the relevant line. End with exactly one line: ANSWER: <id>"
"u3|Find the file in /tmp/bench-fs whose content mentions \"Runbook line 42\" and return the item id (the parent folder name). End with exactly one line: ANSWER: <id>"
)

for entry in "${TASKS[@]}"; do
  task="${entry%%|*}"; body="${entry#*|}"
  for i in $(seq 1 "$N"); do
    run_one "$task" "direct" "$i" \
      "Use the benchfs tools directly, one tool call at a time. Do NOT write code, do NOT use codemode. TASK: $body" "$(answer "$task")"
    run_one "$task" "codemode" "$i" \
      "Write ONE codemode script that calls the benchfs tools and computes the answer; intermediate tool results must only exist inside the script. TASK: $body" "$(answer "$task")"
  done
done
echo "mcp bench complete -> $OUT"
# NOTE: real-MCP bench requires user settings.projectServers="allow" (project servers
# auto-load in every project once set — that is the documented trade-off; disable after
# benchmarking if you don't want it).
