
## 2026-12-07 — patching harness extension files (long TS/JS content)
Long `edit`/`write`/heredoc payloads containing template literals (${...}, backticks) get mangled in transit. Working form: ONE python script via plain-ASCII heredoc that applies each change with `s.count(anchor)==1` asserts, prints per-patch OK lines, writes at the END. Verify ground truth with `python3 -c "print(open(p).read())"` — sed/rtk displays can render artifacts that are NOT on disk. Never trust a write-tool echo; always `node --check` or import the module after.

## ledger_audit (2026-12-14, corrected)
`run_saved_script(name="ledger_audit")` failed in the weekly automation because of a Python %-format bug
(`10%` unescaped in the R2 proposal line -> "not enough arguments"); fixed as `10%%` in scripts/ledger_audit.js.
It is NOT truncated (verified `truncated:false`) - call it directly, do not wrap it in a node/ctx_execute stub.
PRIME-TIER now reads CONFIG-harness.json modelTiers.primeAliases (the old `'prime' in model` test never matched
real model ids); NON-FLASH by model line explains the "other" share.

wait-for-job: pass timeoutS <= 100. The script sets ctx_execute timeoutMs = timeoutS+15s; the held-turn guard
rejects anything > 120000, so timeoutS=110 and 600 both fail with "Held-turn guard...". timeoutS=100 works and
returns "TIMEOUT after 100s (still running, pid=...)" which lets you loop with short checks.
