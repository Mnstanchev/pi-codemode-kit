# Hint: choosing between codemode and ctx_execute (learned 2026-12-07, example-site Meta CAPI session)

**Rule:** If the script calls `tools.*` (read, bash, mcp, etc.) → use `codemode` (QuickJS sandbox, supports top-level `await`, `return`, `store()`). Never `ctx_execute` — there `tools` is undefined and top-level await is a SyntaxError in Node CJS.

**Rule:** `ctx_execute` is for plain subprocess code that does NOT call tools (shell one-liners, node/python snippets operating on files/env). `language:"shell"` means bash code, not JS.

**Failure signature:** `SyntaxError: await is only valid in async functions` from ctx-exec temp file = you meant codemode.

**Also:** `tools.read` in codemode takes `{path, offset, limit}`; large outputs → return filtered slices (`t.slice(...)`), keep return <20 lines per AGENTS.md Code Mode rubric.
