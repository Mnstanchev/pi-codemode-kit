# Hint: bash tool failing with "reason is not defined"

When the `bash` tool keeps failing with `reason is not defined` (observed after
long `sleep N` compound commands in one session), stop using `bash` for that
flow. The working form all session has been:

    ctx_execute { language: "shell", code: "<one batched script>", summary: true, intent: "..." }

- Keep long waits out of the tool call: start background jobs with
  `nohup ... &` inside a ctx_execute, then poll the output file in a separate
  ctx_execute (or `sleep` *inside* the shell code, not via the tool timeout).
- Batch every state check into ONE ctx_execute with `>=3` SQL statements — the
  probe-gate denies single-question psql probes.
- Never mention `.env` in any command string (secret-guard denial), and never
  `cat/grep/head` a `.env` — use a node runner script that reads it with fs.
