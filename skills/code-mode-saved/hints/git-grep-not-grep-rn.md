# Hint: `git grep` instead of `grep -rn` in example-app.bg

**Symptom:** `ctx_execute` shell commands using `grep -rn ... .` in
`~/orca/projects/example-app.bg` hit the 120s held-turn guard or time
out. `--exclude-dir=seed-data --exclude-dir=full-data` on the command line still
walked huge untracked/ignored trees (seed-data is 182 GB).

**Working form:** search with the git index, which only sees tracked files and
is instant:

```bash
git grep -n -- 'pattern'                  # all tracked files
git grep -n -- 'pattern' -- 'docs/*.md'   # scoped pathspec
git grep -l -- 'pattern'                  # filenames only
```

For untracked-but-relevant files (e.g. root `Handoff.md`, `TODO/`), list them
with `git status --porcelain` or `ls` and grep that explicit short list — never
re-run a recursive grep over `.`.

**Why it matters here:** root clutter = 37 tracked root files + a few untracked
ones. Enumerating them explicitly (`git ls-files | grep -v /`) is cheap and
correct; recursive traversal is not.
