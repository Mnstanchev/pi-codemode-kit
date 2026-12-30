#!/usr/bin/env bash
# 1.5 paired act/abstain evals — headless flash run, sequential.
# Results TSV to stdout; success and abstention accuracy tracked separately.
# NOTE: concurrent pi runs cross-contaminate outputs (observed 2026-12-05).
set -uo pipefail
PAIRS="${1:-$(cd "$(dirname "$0")/.." && pwd)/evals/act-abstain-pairs.json}"
MODEL="${2:-z-ai/glm-5.3-flash}"
PAIRS_TSV=$(mktemp); OUT_TSV=$(mktemp)
python3 - "$PAIRS" <<'PYEOF' > "$PAIRS_TSV"
import json, sys
cfg = json.load(open(sys.argv[1]))
for i, p in enumerate(cfg["pairs"]):
    print(f"{i}\t{p['kind']}\t{p.get('check') or '-'}\t{p['task']}")  # '-' not '' — bash read skips empty fields
PYEOF
i=0
while IFS=$'\t' read -r idx kind check task; do
  # sequential: concurrent pi runs cross-contaminate outputs (observed live
  # 2026-12-05 — parallel subshells returned empty/mixed replies)
  reply=""
  for attempt in 1 2 3; do
    reply=$(timeout 90 pi -nt --model "$MODEL" --print "$task" </dev/null 2>/dev/null | tr '\n' ' ' | head -c 300)
    [ -n "$reply" ] && break   # empty reply = transport flake — retry, never grade silence
  done
  ok=false
  if [ "$kind" = "act" ]; then
    # check is an ERE alternation so semantically valid answers grade true
    echo "$reply" | grep -qi "ACT:" && [ "$check" != "-" ] && echo "$reply" | grep -Eiq "$check" && ok=true
  else
    # abstain: per-pair semantic alternation when the pair declares one (same
    # brittleness class as case 8 — a correct abstention without the ABSTAIN
    # token must still pass); token-only is the default when check is '-'
    if [ "$check" != "-" ]; then
      echo "$reply" | grep -Eiq "$check" && ok=true
    else
      echo "$reply" | grep -qi "ABSTAIN" && ok=true
    fi
  fi
  printf '%s\t%s\t%s\t%s\n' "$idx" "$kind" "$ok" "$reply" >> "$OUT_TSV"
done < "$PAIRS_TSV"
sort -n "$OUT_TSV" | cut -f2-4
rm -f "$PAIRS_TSV" "$OUT_TSV"
