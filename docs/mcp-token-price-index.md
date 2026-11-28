# MCP Token Price Index (2026-11-28)

Schema cost each server would add to a prompt if all tools were loaded the
naive way (tools/list → chars/4 token estimate; deterministic, re-derivable
with `bin/price-index`). Code mode makes this cost zero — schemas are read on demand.

| server | tools | schema tokens (est) | tokens/tool |
|---|---|---|---|
| rea | 263 | 42,992 | 163 |
| github | 46 | 10,590 | 230 |
| awwwards | 41 | 8,510 | 207 |
| chrome-devtools | 33 | 6,187 | 187 |
| inspo | 15 | 3,510 | 234 |
| codebase-memory-mcp | 15 | 2,991 | 199 |
| postgres | 13 | 2,760 | 212 |
| sketchup | 20 | 2,570 | 128 |
| blender | 26 | 1,236 | 47 |
| git | 14 | 1,235 | 88 |
| pencil | 6 | 981 | 163 |
| sons-ssh | 6 | 349 | 58 |
| dikrasin-ssh | 4 | 274 | 68 |
| amabel-mcp | 4 | 274 | 68 |
| martymiele-ssh | 4 | 274 | 68 |
| mobile-ux-reference | 4 | 243 | 60 |
| benchfs | 4 | 101 | 25 |
| magic | 0 | 0 | 0 |

**Total: 85,077 tokens ≈ the entire tool catalog of this machine, paid every turn, by every session, in the naive setup.**
