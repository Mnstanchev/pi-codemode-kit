#!/usr/bin/env bash
# orca-env-bridge.sh — run a command with an .env file passed to the child WITHOUT
# the agent ever reading secret values (R-004). Copies the env file to a 0600 temp
# file, runs the command, removes the temp file.
# Usage: orca-env-bridge.sh <env-file> <command...>
set -euo pipefail
ENV_FILE="$1"; shift
[ -f "$ENV_FILE" ] || { echo "orca-env-bridge: no env file at $ENV_FILE" >&2; exit 2; }
TMP="$(mktemp -t orca-env.XXXXXX)"; chmod 600 "$TMP"
cp "$ENV_FILE" "$TMP"
trap 'rm -f "$TMP"' EXIT
set -a; . "$TMP"; set +a
exec "$@"
