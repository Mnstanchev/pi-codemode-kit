# AGENTS.md rubric — paste this into your agent's instructions file

The pattern only pays off when the model knows *when* to write scripts. This is the policy:

# Code Mode rubric — script vs direct tool call

- **Direct call:** 1 call, or the result needs judgment / user approval / irreversible write before the next step.
- **One `codemode` script:** more than ~10 items, any loop or fan-out (list issues/PRs/files, N pages, N screenshots, N table rows, multi-server probes), or a result over ~20 lines that would be filtered anyway. Chain calls with `Promise.allSettled`, filter in script variables, and `return` only the lines/counts the model needs to read. Keep cross-call state in `store()`/`load()`, never by pasting results back into the conversation.
- **One batch shell call:** same rule for bash/CLI output (repo sweeps, test runs, log analysis, URL research).
- **Keep direct:** edits on confirmed scope, destructive ops, per-call approval, and single judgment calls. Never hide bulk writes inside one script — each write step still needs its own approval.
- **Copy a recipe, don't reinvent**: load the `code-mode-recipes` skill and adapt its tested skeletons. LLMs write better scripts against patterns they have already seen — that is the whole Cloudflare insight.
- **Prefer `run_saved_script`** for recurring tasks: one call with params, zero script-authoring tokens. Check the saved library before writing a new script.
- **Offload filtering to cheap models**: inside a script, use a small classifier to triage N items and return only the survivors, instead of reading N raw results into the main model's context.
- **Prefer deterministic script steps over model judgment for mechanical transforms** (joins, filters, format conversions, pagination).
- **Stage intermediate state outside the conversation** — `store()`/`load()` for small JSON, temp files for large payloads.
- **Cache stability**: don't edit MCP descriptions or codemode settings mid-session — the codemode description is part of the prompt cache; changes after the first reply cost full re-reads.
- **Save working scripts**: when a script works and the task recurs, add it to the saved library with a header (what it does, tools, quirks). Fix broken saved scripts IN the library.
- **Measure**: run `code-mode-doctor` at cost-review sessions — a FAIL line means config regressed; re-check config before blaming the pattern.
