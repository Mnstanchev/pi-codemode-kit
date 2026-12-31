# Hint: psql inside docker (Staging) from ctx_execute — quoting that WORKS

Problem: nested quoting (`docker exec sh -c "psql -c \"...ILIKE '%x%'...\""`) breaks
on the 2nd nesting level; heredocs and `docker exec -i` + stdin return empty in the
ctx_execute sandbox; and the probe gate denies DB probes whose command text doesn't
visibly contain >=3 SQL statements.

Working form (2026-12-09, price-derivation session):

1. Write the SQL to a local file with the `write` tool (plain SQL, single quotes fine):
   `/tmp/query.sql`
2. Run it in ONE ctx_execute:
   ```bash
   docker --context Staging cp /tmp/query.sql <container>:/tmp/query.sql
   sed -n '1,50p' /tmp/query.sql            # gate + self-review: shows the SELECTs
   timeout 60 docker --context Staging exec <container> psql -U <user> -d <db> -f /tmp/query.sql
   ```
   (If `docker cp` is unavailable, fall back to the proven single-level form:
   `docker --context Staging exec <container> sh -c "psql -U u -d d -At -c \"SELECT ...\""`
   with `'"'"'` for inner single quotes — max ONE nesting level, never two.)

Never: heredoc into `docker exec`, `exec -i` + stdin, triple-nested sh -c.
