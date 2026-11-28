# codebase_memory_mcp — hints

- `search_graph` results are JSON-escaped text (no real newlines) — parse with matchers, never `^` anchors; prefer `file_pattern` for code symbols.
- Stale project? Re-index first: `index_repository` (incremental).
- `check_index_coverage` needs the exact paths you used as evidence — collect them as you go, one call at the end.
- Call `list_projects` once to learn the project name; it is path-derived (`Users-<user>-<repo>`).
