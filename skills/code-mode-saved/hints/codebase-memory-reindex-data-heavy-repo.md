# Hint: re-indexing example-app.bg after a commit (codebase-memory)

`index_repository` (MCP tool) fails on this repo with `Pipeline failed` in default/full
mode — the repo carries `full-data/` (2.8 GB, ~10k HTML/CSV data files from supplier
scrapes) and the indexer chokes parsing them. Blind retries burn turns; the failure says
nothing about repo_path.

Working form (verified 2026-12-26, codebase-memory-mcp 0.10.8):

1. Run the CLI detached (a full run can exceed 120 s held-turn limits):

```bash
nohup codebase-memory-mcp cli --json index_repository \
  --repo-path ~/orca/projects/example-app.bg \
  --mode fast --name Users-user-orca-projects-example-app.bg \
  > /tmp/cbm-run.out 2>/tmp/cbm-run.err &
```

2. Success check = `/tmp/cbm-run.out` contains a JSON object with `"project":"…"` and
   `not_indexed_files` (that IS the success payload, even though it lists thousands of
   skipped data files). No `Pipeline failed` string.
3. Then confirm freshness: `index_status(project="Users-user-orca-projects-example-app.bg")`.
4. `--mode fast` skips similarity/semantic edges; `full`/`moderate` will keep dying on
   full-data until that directory gets a real exclude mechanism (none exists in 0.10.8 —
   no exclude flag, no .cbmignore).
5. The CLI spawns a temporary daemon per command; `codebase-memory-mcp daemon start`
   keeps one warm and removes the startup cost.

Same shape applies to other repos with large data dirs (check `du -sh` before assuming a
flag problem).
