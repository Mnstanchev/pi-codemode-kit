#!/usr/bin/env bash
# Typecheck kit extensions against the REAL installed pi types (the committed tsconfig.json maps pi to an
# `any` shim, which cannot catch event-shape bugs like `event.args` vs `event.input`).
# Usage: bin/typecheck.sh [file.ts ...]   (default: every extensions/*.ts). Self-test first: a planted error must be caught.
set -uo pipefail
KIT="$(cd "$(dirname "$0")/.." && pwd)"
PI_TYPES="$(ls -d "$HOME"/.pi/agent/install/releases/*/node_modules/@earendil-works/pi-coding-agent/dist/index.d.ts 2>/dev/null | sort -V | tail -1)"
[ -n "$PI_TYPES" ] || { echo "typecheck: pi types not found under ~/.pi/agent/install/releases"; exit 2; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
run() { # $1 = JSON array of files
  cat > "$TMP/tsconfig.json" <<JSON
{ "compilerOptions": { "strictNullChecks": true, "noImplicitAny": false, "noEmit": true, "module": "esnext", "moduleResolution": "bundler",
  "skipLibCheck": true, "allowImportingTsExtensions": true, "allowJs": true, "checkJs": false, "types": ["node"],
  "typeRoots": ["$KIT/node_modules/@types"],
  "paths": { "@earendil-works/pi-coding-agent": ["$PI_TYPES"], "typebox": ["$KIT/node_modules/typebox"], "@sinclair/typebox": ["$KIT/node_modules/typebox"] } },
  "files": $1 }
JSON
  (cd "$KIT" && npx tsc -p "$TMP/tsconfig.json" 2>&1)
}
# self-test: the checker must flag a deliberately wrong event field
cat > "$TMP/probe.ts" <<EOF2
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export default function (pi: ExtensionAPI) { pi.on("tool_call", (e) => { const x: number = e.definitelyNotAField; return x; }); }
EOF2
PROBE_OUT=$(run "[\"$TMP/probe.ts\"]"); grep -q "error TS" <<<"$PROBE_OUT" || { echo "typecheck: SELF-TEST FAILED — checker does not catch a planted error (types not resolving?)"; exit 2; }
if [ $# -gt 0 ]; then FILES=(); for a in "$@"; do FILES+=("$(cd "$(dirname "$a")" && pwd)/$(basename "$a")"); done; else FILES=("$KIT"/extensions/*.ts); fi
JSON_FILES=$(printf '"%s",' "${FILES[@]}"); JSON_FILES="[${JSON_FILES%,}]"
OUT=$(run "$JSON_FILES" | grep "error TS" | grep -v "node_modules/")
if [ -n "$OUT" ]; then echo "$OUT"; echo "typecheck: $(echo "$OUT" | wc -l | tr -d ' ') error(s)"; exit 1; fi
echo "typecheck: OK (${#FILES[@]} files, pi types: ${PI_TYPES#$HOME/})"
