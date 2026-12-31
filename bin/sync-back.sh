#!/usr/bin/env bash
# sync-back.sh — reverse the install drift: copy the WORKING versions of every
# kit-owned file from the live pi agent dir back into this repo, then commit
# and push. Run this at session close whenever a kit-owned file was improved
# (the AGENTS.md close ritual references it). Files not owned by the kit
# (orca-*, rtk, image-gc, ponytail, …) are deliberately ignored.
set -euo pipefail
KIT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PI_DIR="${PI_DIR:-$HOME/.pi/agent}"
cd "$KIT_DIR"   # everything below uses kit-relative paths regardless of caller cwd

KIT_OWNED=(
  "extensions/saved-runner.ts"
  "extensions/codemode-savings.ts"
  "extensions/secret-guard.ts"
  "extensions/decision-store.ts"
  "extensions/discovery-gate.ts"
  "extensions/grounding-guard.ts"
  "extensions/ledger-writer.ts"
  "extensions/provenance-guard.ts"
  "extensions/steer.ts"
  "extensions/lib/grounding.mjs"
  "extensions/lib/guard-config.ts"
  "extensions/lib/taint-guard.ts"
  "extensions/openrouter-workspace-cost.ts"
  "extensions/lessons-inject.ts"
  "bin/code-mode-doctor"
)
KIT_OWNED_DIRS=("skills/code-mode-recipes" "skills/code-mode-saved")

changed=0
MARKER_RE=$(paste -sd'|' .sync-markers 2>/dev/null || true)
HOME_TAG=$(printf '%s' "$HOME" | sed 's#^/##; s#/#-#g')
# Live project names must map to public aliases here, or sync-back re-dirties the
# scrubbed master every run (the marker guard then blocks the commit forever).
# Live project names map to public aliases from .scrub-map (gitignored: the live
# names must not live in the tracked script, or the marker guard blocks itself).
SCRUB_MAP_FILE="$KIT_DIR/.scrub-map"
scrub() {
  HOME_TAG="$HOME_TAG" SCRUB_MAP="$SCRUB_MAP_FILE" perl -pe '
    BEGIN {
      $h = $ENV{HOME}; $ht = $ENV{HOME_TAG};
      if (open my $fh, "<", $ENV{SCRUB_MAP}) {
        while (<$fh>) { chomp; s/#.*//; next unless /\S/; my ($l, $a) = split /\s+/, $_; push @m, [$l, $a]; }
      }
      @m = sort { length($b->[0]) <=> length($a->[0]) } @m;
    }
    s|\Q$h\E|~|g; s|\Q$ht\E|Users-user|g;
    for my $p (@m) { my ($l, $a) = @$p; s/\Q$l\E/$a/gi; }
  ' "$1"
}
for f in "${KIT_OWNED[@]}"; do
  if [ -f "$PI_DIR/$f" ]; then
    tmp=$(mktemp); scrub "$PI_DIR/$f" > "$tmp"
    if ! cmp -s "$tmp" "$KIT_DIR/$f" 2>/dev/null; then
      mkdir -p "$(dirname "$KIT_DIR/$f")"
      cp "$tmp" "$KIT_DIR/$f"
      echo "updated: $f"
      changed=1
    fi
    rm -f "$tmp"
  elif [ -f "$KIT_DIR/$f" ]; then
    echo "WARN: $f missing in $PI_DIR (left kit copy untouched)"
  fi
done
OURS_ONLY=(orca_state_audit.js worker-prompt-sweep.js web-research.js)
for f in "${OURS_ONLY[@]}"; do
  [ -f "$KIT_DIR/skills/code-mode-saved/scripts/$f" ] && { git -C "$KIT_DIR" rm -q "skills/code-mode-saved/scripts/$f"; echo "removed (ours-only): $f"; }
done
# The kit keeps its own curated SKILL.md (portable scripts only) — never overwritten.
EXCLUDE_SKILL_MD=1
for d in "${KIT_OWNED_DIRS[@]}"; do
  if diff -rq "$PI_DIR/$d" "$KIT_DIR/$d" >/dev/null 2>&1; then continue; fi
  mkdir -p "$KIT_DIR/$d"
  while IFS= read -r f; do
     rel="${f#./}"
     if printf '%s' "$rel" | grep -qiE "$MARKER_RE"; then echo "skipped (personal name in path): $d/$rel"; continue; fi
     dest="$KIT_DIR/$d/$rel"
     mkdir -p "$(dirname "$dest")"
     tmp=$(mktemp); scrub "$PI_DIR/$d/$f" > "$tmp"
     if ! cmp -s "$tmp" "$dest" 2>/dev/null; then cp "$tmp" "$dest"; echo "updated: $d/$rel"; changed=1; fi
     rm -f "$tmp"
   done < <(cd "$PI_DIR/$d" && find . -type f ! -name SKILL.md $(for o in "${OURS_ONLY[@]:-}"; do [ -n "$o" ] && printf ' ! -name %s' "$o"; done))
done

if [ "$changed" = 0 ]; then
  if [ -z "$(git -C "$KIT_DIR" status --porcelain)" ]; then
    echo "sync-back: kit matches the working library, nothing to commit."; exit 0
  fi
  echo "sync-back: working tree has uncommitted kit changes — verifying and pushing."
fi
# Local verification (replaces the GitHub Actions runner we don't have):
# same checks ci.yml used to run, executed here before anything is pushed.
for f in skills/code-mode-saved/scripts/*.js; do
  # standalone CLIs (shebang) are checked as-is; codemode scripts are wrapped in an async fn
  if head -1 "$f" | grep -q '^#!'; then node --check "$f" || { echo "SYNTAX FAIL: $f"; exit 1; }; continue; fi
  t=$(mktemp -d)/sbcheck.js; { printf '(async()=>{\n'; cat "$f"; printf '\n})()'; } > "$t"
  node --check "$t" || { echo "SYNTAX FAIL: $f"; rm -f "$t"; exit 1; }
  rm -f "$t"
done
bash -n bin/code-mode-doctor && bash -n bin/sync-back.sh && bash -n install.sh || exit 1
export TESTDIR=$(mktemp -d); mkdir -p "$TESTDIR/.pi/agent"
PI_DIR="$TESTDIR/.pi/agent" ./install.sh > /dev/null
test -f "$TESTDIR/.pi/agent/extensions/saved-runner.ts" && \
test -f "$TESTDIR/.pi/agent/skills/code-mode-recipes/SKILL.md" && \
test -x "$TESTDIR/.pi/agent/bin/code-mode-doctor" && echo "verify: OK" || { echo "verify FAILED — not pushing"; exit 1; }

# typecheck + task-list lock (R-019): a broken extension or unresolved task blocks sync
bash bin/typecheck.sh || { echo "verify FAILED — typecheck"; exit 1; }
if [ -f TASKS.md ] && [ -f tasks.json ]; then
  node bin/tasks.mjs check || { echo "verify FAILED — tasks check"; exit 1; }
else
  echo "tasks check skipped (no TASKS.md/tasks.json in the kit)"
fi
cd "$KIT_DIR"
# Never sweep untracked internal files into a public repo: only tracked edits + kit-owned paths.
git add -u
for f in "${KIT_OWNED[@]}" "${KIT_OWNED_DIRS[@]}"; do [ -e "$f" ] && git add "$f"; done
if [ -f .sync-markers ] && git diff --cached --name-only | xargs grep -Flf .sync-markers 2>/dev/null | grep -q .; then
  echo "BLOCKED: personal markers in staged files — fix before commit"; git reset -q; exit 1
fi
if git diff --cached --quiet; then echo "sync-back: nothing to commit"; exit 0; fi
git commit -q -m "sync-back from working pi agent dir ($(date +%F))"
git push origin HEAD
echo "sync-back: committed and pushed."
