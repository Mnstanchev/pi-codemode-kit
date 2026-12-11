# Exact-edit mismatch recovery

When a batch `edit` reports a missing `oldText`, stop retrying the batch. Inspect the exact target lines with `repr()` in one `ctx_execute`, then apply the replacements in one Python script: assert each old string occurs exactly once, perform all replacements in memory, and write only after every assertion passes. Finish with syntax checks and a scoped diff. This avoids partial edits and blind whitespace retries.
