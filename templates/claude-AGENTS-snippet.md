# Claude Code / CLAUDE.md snippet — Code Mode rubric

Paste the block below into your project's `CLAUDE.md` (or `AGENTS.md`). It is the
same policy pi-codemode-kit ships for pi; with the Claude Code plugin (see
`claude-plugin-manifest.json`) the referenced skills and scripts resolve to this
kit's copies. Without the plugin, keep the discipline and skip the `run_saved_script`
line (or run the saved scripts with `node` against your own tooling).

```
# Code Mode rubric — script vs direct tool call

- **Direct call:** 1 call, or the result needs judgment / user approval / irreversible write before the next step.
- **One script:** more than ~10 items, any loop or fan-out (list issues/PRs/files, N pages, N table rows, multi-server probes), or a result over ~20 lines that would be filtered anyway. Chain calls, filter in script variables, and return only the lines/counts the model needs to read.
- **One batch shell call:** same rule for bash/CLI output (repo sweeps, test runs, log analysis, URL research).
- **Keep direct:** edits on confirmed scope, destructive ops, per-call approval, and single judgment calls. Never hide bulk writes inside one script — each write step still needs its own approval.
- **Copy a recipe, don't reinvent**: load the `code-mode-recipes` skill and adapt its tested skeletons.
- **Prefer `run_saved_script`** for recurring tasks: one call with params, zero script-authoring tokens. Check the saved library before writing a new script.
- **Prefer deterministic script steps over model judgment for mechanical transforms** (joins, filters, format conversions, pagination).
- **Stage intermediate state outside the conversation** — scratch files for large payloads, never the chat transcript.
- **Cache stability**: don't edit tool descriptions or code-mode settings mid-session — they are part of the prompt cache; changes after the first reply cost full re-reads.
- **Save working scripts**: when a script works and the task recurs, add it to the saved library with a header (what it does, tools, quirks). Fix broken saved scripts IN the library.
- **Measure**: run `code-mode-doctor` (pi) or audit your session logs at cost-review sessions — a regression in cache-hit rate means config changed; re-check config before blaming the pattern.
```

Note: Claude Code's Code Mode (v2.1.323+) runs its JavaScript outside the sandbox —
see this kit's SECURITY.md for the difference and for the guard layers
(`secret-guard`, manifests, canaries) you should pair with any code mode.
