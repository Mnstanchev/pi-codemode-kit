#!/usr/bin/env bash
# reapply-patches — re-apply local patches that npm/ctx_upgrade overwrite.
# Run AFTER any `ctx_upgrade` or context-mode reinstall. Idempotent: exits 0
# and changes nothing when the patch is already present.
set -euo pipefail
CM_PI="$HOME/.pi/agent/npm/node_modules/context-mode/pi/index.js"
if [ -z "$CM_PI" ] || [ ! -f "$CM_PI" ]; then
  echo "reapply-patches: context-mode/pi/index.js not found — nothing to patch"
  exit 0
fi
if grep -q "is MILLISECONDS" "$CM_PI"; then
  echo "reapply-patches: timeoutMs doc patch already present"
  exit 0
fi
node - "$CM_PI" <<'EOF'
const fs = require("fs");
const p = process.argv[2];
let s = fs.readFileSync(p, "utf8");
const oldText = "`timeoutMs` defaults to and caps at 600000; then the whole process tree is killed.";
const newText = "`timeoutMs` is MILLISECONDS (60000 = 60s); defaults to and caps at 600000; then the whole process tree is killed. A value under 1000 is almost always a unit mistake — pass at least 5000.";
if (!s.includes(oldText)) { console.error("reapply-patches: target string not found — context-mode changed, update this script"); process.exit(1); }
fs.writeFileSync(p, s.replace(oldText, newText));
console.log("reapply-patches: timeoutMs doc patch re-applied");
EOF
