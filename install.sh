#!/usr/bin/env bash
# install.sh — copies the pi-codemode-kit into your pi agent directory.
# Never edits your config files: it prints the snippets to add instead.
set -euo pipefail
PI_DIR="${PI_DIR:-$HOME/.pi/agent}"
KIT_DIR="$(cd "$(dirname "$0")" && pwd)"

[ -d "$PI_DIR" ] || { echo "pi agent dir not found at $PI_DIR (set PI_DIR to override)"; exit 1; }

mkdir -p "$PI_DIR/extensions" "$PI_DIR/skills" "$PI_DIR/bin"
cp "$KIT_DIR/extensions/saved-runner.ts"      "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/codemode-savings.ts"  "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/secret-guard.ts"      "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/decision-store.ts"    "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/discovery-gate.ts"    "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/openrouter-workspace-cost.ts" "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/orca-dashboard-status.ts"  "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/ledger-writer.ts"         "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/provenance-guard.ts"       "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/grounding-guard.ts"        "$PI_DIR/extensions/"
cp "$KIT_DIR/extensions/steer.ts"                 "$PI_DIR/extensions/"
mkdir -p "$PI_DIR/extensions/lib"
cp "$KIT_DIR/extensions/lib/"*.ts "$KIT_DIR/extensions/lib/"*.mjs "$PI_DIR/extensions/lib/"
cp -r "$KIT_DIR/skills/code-mode-recipes"     "$PI_DIR/skills/"
cp -r "$KIT_DIR/skills/code-mode-saved"       "$PI_DIR/skills/"
# every kit script goes to the bin dir — one home per tool, no partial installs
for f in "$KIT_DIR"/bin/*; do
  [ -f "$f" ] || continue
  cp "$f" "$PI_DIR/bin/"
done
chmod +x "$PI_DIR/bin/"* 2>/dev/null || true

echo "Copied: 11 extensions (+ lib/), 2 skills, all kit bin scripts -> $PI_DIR"
echo
echo "Next steps:"
echo "1. Make sure codemode is enabled in $PI_DIR/settings.json:"
cat <<'EOF'
   "defaultTools": ["+codemode"],
   "codemode": { "inlineBudget": 1500 },
EOF
echo "2. (optional) Point MCP servers at codemode exposure — see templates/mcp.example.json"
echo "3. Paste templates/AGENTS-rubric.md into your AGENTS.md  <- highest leverage"
echo "4. Start a new pi session and run: $PI_DIR/bin/code-mode-doctor"
