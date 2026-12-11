# ctx_execute args — exact field names (2026-12-07)

`ctx_execute` takes `language`, `code`, `intent`, `timeoutMs` (MILLISECONDS, max 600000), optional `file`.
NOT `timeout` — `"timeout": "30000"` fails schema validation ("unknown field").
Shell heredocs inside `code` work, but for python scripts prefer writing the script to a file
first (write tool) and running `python3 /path/script.py` — fewer quoting failures.
Blocked >120s in-turn → nohup + done-marker pattern; marker-wait shell loop is exempt.

## Repeat offender (2026-12-07): omitting `language` on ctx_execute
Every ctx_execute call needs `language` ("shell" etc.) — omitting it fails schema
validation ("language: missing"). When composing multi-line scripts, set language
FIRST, then code. Same for tool kwargs: `timeoutMs` not `timeout`.

## Repeat offender #2 (2026-12-07): `language` omitted when a call starts fresh
After ANY failed/validated-args error, the NEXT call still needs `language:"shell"` set
explicitly — do not re-send the same args without it. Pattern that always works:
ctx_execute with {language:"shell", code, intent, timeoutMs}. Multi-line shell with
sed -n ranges is fine once language is present.
