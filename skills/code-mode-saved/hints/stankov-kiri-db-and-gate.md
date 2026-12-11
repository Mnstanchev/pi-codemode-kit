# Stankov DB / discovery-gate working forms (2026-12-10)

- Tenant DBs live in the Kiri live stack: `docker --context kiri exec stankov-postgres-1 psql -U stankov -d stankov_t_sklad -At -c "..."` (warehouse.* schema; main_warehouse is a shell DB).
- Heredocs into `docker exec` WITHOUT `-i` swallow stdin → empty output. Always pass SQL via `-c` (or `docker cp` + `-f`).
- Discovery gate counts bash grep/sed streaks: use codebase-memory `get_code_snippet` / `search_code` first; for legit DB/docker work prefix `DISCOVERY_GATE_ALLOW=1 bash -c '...'` inside ctx_execute.
- Long psql outputs get indexed — print compact single-line concats (`a||b||c`), not raw tables.
- Full import handler flow is one function: get_code_snippet Users-stanchito-orca-projects-stankov.bg.modules.warehouse.src.price-lists.handleTemplateImportCommand.
