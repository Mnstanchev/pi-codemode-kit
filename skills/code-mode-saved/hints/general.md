
## 2026-12-07 — patching harness extension files (long TS/JS content)
Long `edit`/`write`/heredoc payloads containing template literals (${...}, backticks) get mangled in transit. Working form: ONE python script via plain-ASCII heredoc that applies each change with `s.count(anchor)==1` asserts, prints per-patch OK lines, writes at the END. Verify ground truth with `python3 -c "print(open(p).read())"` — sed/rtk displays can render artifacts that are NOT on disk. Never trust a write-tool echo; always `node --check` or import the module after.
