#!/usr/bin/env bash
# P3.3 signed scripts + delegation signatures: sha256 manifest over the saved
# script library. Verify fails if any script changed since the last sign —
# delegation chains can then be trusted end-to-end (the chain certifies WHAT code ran).
set -euo pipefail
DIR="${KIT_DIR:-$HOME/pi-codemode-kit}/skills/code-mode-saved/scripts"
MANIFEST="${KIT_DIR:-$HOME/pi-codemode-kit}/.script-manifest.sha256"
MODE="${1:-verify}"
case "$MODE" in
  sign) (cd "$DIR" && shasum -a 256 *.js | sort) > "$MANIFEST"; echo "signed: $(wc -l < "$MANIFEST") scripts -> $MANIFEST" ;;
  verify)
    if [ ! -f "$MANIFEST" ]; then echo "FAIL no manifest — run sign first"; exit 1; fi
    if ! (cd "$DIR" && shasum -a 256 *.js | sort) | diff -q - "$MANIFEST" >/dev/null; then
      echo "FAIL script library drifted since last sign (P3.3) — re-sign after review:"; exit 1
    fi
    echo "OK script library matches signed manifest ($(wc -l < "$MANIFEST") scripts)"
    ;;
  *) echo "usage: sign-scripts.sh sign|verify"; exit 2 ;;
esac
