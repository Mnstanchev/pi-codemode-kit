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

# Patch 2: held-turn guard in ctx_execute (2026-11-30)
if grep -q "Held-turn guard" "$CM_PI"; then
  echo "reapply-patches: held-turn patch already present"
else
  node - "$CM_PI" <<'EOF2'
const fs = require("fs");
const p = process.argv[2];
let s = fs.readFileSync(p, "utf8");
const old2 = "  const env = buildChildEnv(process.env, extra);\n  const timeoutMs = input.timeoutMs ?? EXEC_TIMEOUT_MS;";
const new2 = old2 + "\n  const markerWait = /while[\\s\\S]{0,200}?sleep[\\s\\S]{0,200}?(marker|done\\.marker|exit_code)/.test(input.code) && /while/.test(input.code);\n  // 2026-12-06: only an EXPLICITLY requested long timeout is a held turn — an\n  // absent timeoutMs inherits the 600s cap but the script is not asking to wait.\n  if ((input.timeoutMs ?? 0) > 120000 && process.env.HELD_TURN_ALLOW !== \"1\" && !markerWait) {\n    return fail5(\"Held-turn guard: this ctx_execute can block >120s (timeoutMs=\" + timeoutMs + \") without an exit-marker wait. Sanctioned pattern: launch the job detached (nohup + marker), END THE TURN, then ONE ctx_execute whose script polls the marker in a shell loop (marker-wait shape is exempt) - or set HELD_TURN_ALLOW=1 for a justified long wait.\");\n  }";
if (!s.includes(old2)) { console.error("reapply-patches: held-turn anchor not found"); process.exit(1); }
fs.writeFileSync(p, s.replace(old2, new2, 1));
console.log("reapply-patches: held-turn patch applied");
EOF2
fi
