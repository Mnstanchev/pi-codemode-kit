# Codex instructions snippet — batching discipline (honest version)

Codex reads `AGENTS.md`, so the rubric drops in directly — but Codex has no
code-mode runtime (no script sandbox with tool access), so two lines change.
Paste into your repo's `AGENTS.md`:

```
# Batching rubric — script vs direct call

- **Direct call:** 1 call, or the result needs judgment / user approval / an irreversible write before the next step.
- **One batch shell command:** more than ~10 items, any loop or fan-out (list issues/PRs/files, N pages, N table rows, multi-host probes), or output over ~20 lines that would be filtered anyway — write ONE compound shell pipeline (xargs, jq, awk, grep -c) and print only the summary. Never paste raw bulk output into the chat.
- **Keep direct:** edits on confirmed scope, destructive ops, per-call approval, and single judgment calls.
- **Prefer deterministic pipeline steps over model judgment for mechanical transforms** (joins, filters, format conversions, pagination).
- **Stage intermediate state outside the conversation** — temp files for large payloads, never the chat transcript.
- **Measure**: keep an eye on token burn; if a task needed N>5 round trips of raw output, it should have been one pipeline.
```

What does NOT carry over: `run_saved_script`, the sandbox, manifests, and the
per-script ledger are pi-side mechanisms. In Codex, the equivalent discipline is
the compound shell command plus this kit's ledger reader (`bin/read-ledger.js`)
run against any pi sessions that share the workspace.
