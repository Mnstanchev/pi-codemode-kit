# Proposal: a "pi" hygiene profile for CATES (2026-11-29, item 32)

Drafted after running `cates-analyzer` on a live pi setup (`~/.pi/agent`):
score 83/B, with **39 discovery limitations** — CATES sees `AGENTS.md` and
`mcp.json` but none of pi's configuration surfaces.

## What CATES cannot see in a pi setup today

| Surface | Token scope | Checks a pi profile would add |
|---|---|---|
| `settings.json` | conditional | `defaultTools`/`defaultThinkingLevel` sanity, compaction thresholds, retry config, unpinned package list in `packages` |
| `extensions/*.ts` | always-loaded at boot (no hot-reload) | extension count/budget (extensions cost every session boot), silent-catch detection (guardError logging), hook-handler hygiene |
| `skills/*/SKILL.md` | on-demand | YAML frontmatter validity (invalid frontmatter = startup warning), description quality, size budgets |
| `prompts/`, `agent-discipline.md` | always-loaded | duplication with AGENTS.md (cross-product mirrors — MA01), always-loaded token share |
| `mcp-adapter.json`, `mcp.json` | conditional | already partly covered (unpinned npx/uvx finding worked); pi-specific: disabled-server retention |
| npm `packages` list | boot | version pinning (same supply-chain rule as MCP servers) |

## Precedent

The Copilot hygiene profile (`docs/COPILOT-HYGIENE.md`) is exactly this shape
for another client: experimental, non-scoring, per-target checks, policy file
with dated owner-bearing suppressions. A pi profile mirrors it.

## Why it matters to us

1. Our TE001 fix (always-loaded 2,748 → 1,161 tokens) was found by CATES and
   fixed manually — a pi profile would automate the discovery side.
2. pi extensions load at boot only: the "always-loaded" concept for pi is
   extensions, which CATES currently counts as zero.
3. Positions pi-codemode-kit's ledger + guards inside the Nov-2026
   token-economics standardization instead of parallel to it.

## Proposed upstream contribution

Draft PR text ready (this file + the check table). Ownership decision pending:
the profile should be contributed by the user's GitHub account (Mnstanchev)
after a clean fork+build of microsoft/cates — external, user-visible action,
requires explicit go-ahead.
