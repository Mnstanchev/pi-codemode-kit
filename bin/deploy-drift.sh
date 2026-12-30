#!/usr/bin/env bash
# deploy-drift.sh — show files where the kit differs from the deployed agent dir.
# Default: report as WARN lines, exit 0. --strict: exit 1 when any drift exists.
# Scope: the files install.sh copies (extensions + lib + the two skills), not bin.
set -uo pipefail
KIT="$(cd "$(dirname "$0")/.." && pwd)"
PI_DIR="${PI_DIR:-$HOME/.pi/agent}"
strict=0; [ "${1:-}" = "--strict" ] && strict=1
drift=0

cmp_one() {
  local rel="$1"
  if [ ! -f "$PI_DIR/$rel" ]; then
    echo "WARN deploy-drift: missing in $PI_DIR: $rel"; drift=$((drift+1)); return
  fi
  if ! cmp -s "$KIT/$rel" "$PI_DIR/$rel"; then
    echo "WARN deploy-drift: kit newer/diverged: $rel"; drift=$((drift+1))
  fi
}

for f in "$KIT"/extensions/*.ts; do cmp_one "extensions/$(basename "$f")"; done
for f in "$KIT"/extensions/lib/*; do [ -f "$f" ] && cmp_one "extensions/lib/$(basename "$f")"; done
for f in "$KIT"/skills/code-mode-saved/scripts/*; do cmp_one "skills/code-mode-saved/scripts/$(basename "$f")"; done
cmp_one "skills/code-mode-saved/SKILL.md"

if [ "$drift" -eq 0 ]; then echo "OK deploy-drift: kit == deployed (extensions + skills)"; exit 0; fi
echo "deploy-drift: $drift file(s) differ — deploy deliberately per R-016 (diff first, install second)"
[ "$strict" -eq 1 ] && exit 1
exit 0
