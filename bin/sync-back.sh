#!/usr/bin/env bash
# sync-back.sh — reverse the install drift: copy the WORKING versions of every
# kit-owned file from the live pi agent dir back into this repo, then commit
# and push. Run this at session close whenever a kit-owned file was improved
# (the AGENTS.md close ritual references it). Files not owned by the kit
# (orca-*, rtk, image-gc, ponytail, …) are deliberately ignored.
set -euo pipefail
KIT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PI_DIR="${PI_DIR:-$HOME/.pi/agent}"

KIT_OWNED=(
  "extensions/saved-runner.ts"
  "extensions/codemode-savings.ts"
  "extensions/secret-guard.ts"
  "extensions/decision-store.ts"
  "extensions/discovery-gate.ts"
  "extensions/openrouter-workspace-cost.ts"
  "bin/code-mode-doctor"
)
KIT_OWNED_DIRS=("skills/code-mode-recipes" "skills/code-mode-saved")

changed=0
for f in "${KIT_OWNED[@]}"; do
  if [ -f "$PI_DIR/$f" ]; then
    if ! cmp -s "$PI_DIR/$f" "$KIT_DIR/$f" 2>/dev/null; then
      mkdir -p "$(dirname "$KIT_DIR/$f")"
      cp "$PI_DIR/$f" "$KIT_DIR/$f"
      echo "updated: $f"
      changed=1
    fi
  elif [ -f "$KIT_DIR/$f" ]; then
    echo "WARN: $f missing in $PI_DIR (left kit copy untouched)"
  fi
done
for d in "${KIT_OWNED_DIRS[@]}"; do
  if diff -rq "$PI_DIR/$d" "$KIT_DIR/$d" >/dev/null 2>&1; then continue; fi
  mkdir -p "$KIT_DIR/$d"
  (cd "$PI_DIR/$d" && find . -type f | while read -r f; do
     dest="$KIT_DIR/$d/${f#./}"
     mkdir -p "$(dirname "$dest")"; cmp -s "$PI_DIR/$d/$f" "$dest" || { cp "$PI_DIR/$d/$f" "$dest"; echo "updated: $d/${f#./}"; changed=1; }
   done)
done

if [ "$changed" = 0 ]; then echo "sync-back: kit already matches the working library."; exit 0; fi
cd "$KIT_DIR"
git add -A
git commit -q -m "sync-back from working pi agent dir ($(date +%F))"
git push origin HEAD
echo "sync-back: committed and pushed."
