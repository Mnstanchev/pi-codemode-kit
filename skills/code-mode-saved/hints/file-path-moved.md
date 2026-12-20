# FileNotFoundError on a path that just worked = the file moved, not a sandbox bug

Symptom (2026-12-15, example-app plan session): three consecutive `ctx_execute` runs failed with
`FileNotFoundError` on `TODO/desktop-hyperfast.md` — both relative and absolute. Blind retries
(cd, absolute path) all failed the same way.

Cause: the directory had been relocated mid-session (`TODO/` → `docs/todo/`). Nothing was wrong
with `ctx_execute`.

Do instead, once:
1. `ls` the parent, then `find . -maxdepth 3 -name '<file>'` — resolve the real path.
2. Re-run the edit against the resolved path.
3. Never retry the same failing path twice; a second identical failure means the premise is wrong.

Rule: after one `FileNotFoundError`, resolve before retrying. Two identical failures = stop and
locate.
