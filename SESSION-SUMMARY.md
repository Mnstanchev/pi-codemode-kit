# SESSION SUMMARY — Code Mode system (2026-11-27)

Read this file first in a new session; it replaces re-reading anything.

## What exists now (all committed)

**Local pi system** (`~/.pi/agent`, git repo pushed to PRIVATE `github.com/Mnstanchev/pi-agent-config`):
- Rubric in `AGENTS.md` ("# Code Mode rubric", 13 rules incl. worker-spec injection line + secret-safety line)
- `skills/code-mode-recipes/` — R1–R10 tested skeletons, quirks documented (frontmatter YAML fixed — descriptions quoted)
- `skills/code-mode-saved/` — library convention + `scripts/*.js`: evidence-chain, fleet-ping, ns-brief-prefetch (runner-executable, ARGS-parameterized)
- `extensions/saved-runner.ts` — `run_saved_script(name, args?)` tool: saved scripts as first-class tools; node:vm shims (tools via ctx.executeTool, store/load per-script files, discovery from ctx.tools); CONNECT-RACE retry built in
- `extensions/codemode-savings.ts` — per-script ledger `~/.pi/codemode-savings/savings.jsonl` (scriptChars, childChars, outputChars, keptOutChars)
- `extensions/secret-guard.ts` — blocks ~/.pi/agent/auth.json, .ssh, publisher keys; asks for repo .env/.pem/.key
- `bin/code-mode-doctor` — 6 checks + cost trajectory + daily series + usage + savings-by-script

**Public kit** (PUBLIC `github.com/Mnstanchev/pi-codemode-kit`): sanitized copies of all of the above + README (Inkling/honest-math framing), templates (mcp.example.json, AGENTS-rubric.md), install.sh, CI workflow (NOTE: GitHub Actions blocked by account billing lock — user must fix), v1.0.0 release, discussions.

**Live landing page**: `mnstanchev.github.io/pi-codemode-kit` (gh-pages branch) — Inkling-style redesign (white/warm paper, Source Serif 4 + Archivo + IBM Plex Mono, highlighter marks, model-card family grid, capability grid, terminal receipt, honest-math). impeccable detector: 0 anti-patterns, 3 advisories. Keywords verified in live copy: code mode, programmatic tool calling, mcp context window, context rot, too many mcp tools, token cost. gh-pages = exact site mirror; master = source (they reconciled after branch tangles — deploy = copy docs/site/index.html + savings.svg to gh-pages root).

## Measured numbers (through 2026-11-27 test battery)

| Test | payload in | summary out | kept out |
|---|---|---|---|
| evidence-chain (Dikrasin, route pattern) | 2,769 | 92 | 96.7% |
| fleet-ping (15 servers) | 3,314 | 28 | 99.2% |
| ns-brief-prefetch | 54 | 12 | 77.8% |
| **battery total** | **6,137** | **132** | **97.8%** |

Earlier: 427 schemas → 0 prompt; one real session 734 input tokens/response vs siblings 2,400–3,770; ~50% end-to-end banked target (agent-swarm's honest rewrite); 228 agent-written scripts in 3 days; median output 323 chars. 30-day baselines to beat: stankov.bg 99M input/$114; Dikrasin.bg 11M/$16.46.

## Verify quickly (new session)

```bash
~/.pi/agent/bin/code-mode-doctor          # 8 OK lines expected
python3 - <<'PY'  # savings ledger tail
import json
for l in open('/Users/stanchito/.pi/codemode-savings/savings.jsonl').readlines()[-5:]: print(json.loads(l))
PY
```
Headless single-script test (slow ~60-120s, spawns real session):
`cd /tmp && pi --print -e ~/.pi/agent/extensions/saved-runner.ts 'Use run_saved_script: name="fleet-ping"'`

## Test battery results (2026-11-27 evening, this session)

**Passed:** config doctor all-green; all 3 saved scripts live (fleet-ping 15+ servers/10.4s; evidence-chain located Dikrasin checkout handler `apps/storefront/src/app/api/checkout/create-payment-intent/route.ts`, coverage clean, 14.1s; ns-brief-prefetch 4 namespaces); store/load roundtrip; saved-runner error handling (clean error on bad name, tolerant of extra args); 4 MCP namespaces probed in parallel from one script; SSH probes; secret-guard Tier-1 (auth.json blocked in codemode); models.classify with correct signature (state + questions.instructions/criteria; 61 tokens, ~$0.0000012/triage; `instructions` not `instruction`, `getAvailableOfType("classifier")[0]` is the model arg); headless runner test exit 0; landing page live 200/25KB, all 5 keywords in copy, 29 a11y elements, screenshot-verified.

**Findings:**
1. secret-guard Tier-2 (.env/.pem/.key) FAILS OPEN in codemode/headless: `ctx.ui.confirm` resolves truthy with no human, read proceeds. Tier-1 blocklist still hard-blocks. Fix: treat undefined/absent confirm result as deny in non-interactive contexts.
2. Savings ledger logs 0 childChars for ns-brief-prefetch — its inner `describeNamespace` calls aren't counted (measurement gap, not behavior).
3. `tools.bash` inside codemode returns an object `{output, truncated, exit_code}` in this context (shape quirk confirmed again).
4. AGENTS.md hard gate applies to read/bash inside codemode too; an uncaught gate throw aborts the whole script and loses earlier caught results — wrap every gated call in try/catch.

## Open items / next steps

1. **Banked number**: one clean week of ledger data vs 30-day baselines (doctor prints it; waiting, not building)
2. **User actions**: fix GitHub billing lock (Actions dead account-wide); open Figma window + enable Dev Mode MCP; set MAGIC_API_KEY; social preview image; pin repo; record YouTube video (script in `docs/launch-kit/youtube-script.md`); submit awesome-list PRs (drafts in `docs/launch-kit/awesome-pr-drafts.md`); execute the 48h launch (X thread in `docs/launch-kit/x-launch.md`)
3. **Gate queue** (`docs/GATE-REPORT.md`): ~20 open FAILs, one family — sections under-fill their 900px screens (sparse/air/gaps); hub diagram renders but scroll-reveal doesn't fire headless; three terminal labels truncate
4. **Design debt**: landing page design churned between three worlds this session (tasteskill stone-blueprint triptych → Inkling style won). gh-pages == master source now; verify before editing
5. **Claude workers**: CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1 staged in ~/.claude/settings.json, inert until Claude Code ≥2.1.323 (currently 2.1.292)

## Hard-won quirks (do not re-derive)

- search_graph output is JSON-escaped text (no real newlines; parse with matchers, no ^ anchors); use file_pattern for code symbols; re-index stale projects (index_repository incremental)
- Proxy tool names = describeNamespace() names minus `mcp__<server>__` prefix
- GitHub MCP: tool names prefixed (github_list_issues), GraphQL enums UPPERCASE, no list_repositories (use search)
- postgres-mcp: connect → query with camelCase connectionId; results are JSON string + `structuredContent:` block (split-parse); "No result found." = empty set
- SSH tool is `ssh_execute`; classifier models only via getAvailableOfType; tools.bash shape varies (string when context-mode intercepts)
- Large nested results get context-mode'd (indexed stub + trailer) — aggregate inside the tool call
- Docker/Kiri only: `docker --context kiri`, never Docker Desktop
- Gate blocks are catchable Errors inside codemode (discovery-gate says so in its reason); canonical bash helper: `const bashText = r => typeof r === "string" ? r : (r.output ?? "")` — never count lines from intercepted bash output
- RESOLVED (2026-11-27 late): the "headless cold-gate wedge" was MISDIAGNOSED — the gate was never the problem. Root cause: settings.json defaulted to `ollama/inkling-2-mini`, whose generate requests hang (model loaded 100% GPU via mlx runner, zero bytes returned even on a direct local API generate; control test: `pi --no-extensions --print` also wedged, so extensions/gate/context-mode were exonerated). Every fresh headless session wedged on that model; the interactive session looked fine only because its model got switched to openrouter glm-5.3-flash. Fix: `defaultModel` → `z-ai/glm-5.3-flash` (openrouter), `defaultThinkingLevel: high` unchanged. Verified end-to-end headless: fresh `pi --print` on a cold gate → bash blocked → ctx_resume → ctx_search → bash retry → correct output, 8.5s, exit 0. Diagnostic shortcut: read the wedged session's JSONL (`~/.pi/agent/sessions/**`) — a lone `model_change` + `stop=aborted` with 0 output tokens names the hung model immediately.
- secret-guard: repo secrets DENIED from scripts outright (fail-open fixed); interactive direct calls ask
- runner ledger now counts discovery-shim payloads into childChars

## Build-out (2026-11-27 late): shipped v1.1+v1.2 core

- **Ledger v2** (`codemode-savings.ts`): rows now carry sessionId + toolCallId + scriptHash → doctor joins billed cost/cache traffic/model per script call
- **Loop guard** (`saved-runner.ts`): 200-call budget per script (`// @maxcalls N` override)
- **Secret scrubber** (`saved-runner.ts`): tool results redacted (provider keys/JWT/PEM/hex) before reaching script+context; `redactions` logged
- **waste-audit** (`bin/waste-audit`, `doctor --waste-audit`): repeat reads, loops, gate retries, cache misses, aborted turns, system injections — TokenEconomizer taxonomy
- **Doctor v2**: ledger cost/cache join, per-model script fitness, dedup promotion proposals → `~/.pi/codemode-savings/promote.md`
- **Bench** (`bench/`): deterministic fake acme API (pagination/deep-nesting/30k-logs/absence/join/injection-canary traps), 6 tasks × direct vs codemode arms, grader + usage extraction from session JSONL, `analyze.py` summary
- **scheduled-run.sh**: batch mode (N scripts, one session)
- **SECURITY.md**: threat model vs Cloudflare Code Mode exploit research; honest unmitigated list
- **README**: arXiv citations (2607.12161 token≠cost, 2608.06370 bitter lesson), when-NOT-to-use, sandbox comparison vs Claude Code docs

## Full build (2026-11-28): items 1-6 + measurement caveats closed

- Permission manifests (`@requires ns:level`), enforced in saved-runner; audit mode for undeclared; `CODEMODE_MANIFEST=off` escape hatch. Verified live: fleet-ping's out-of-manifest probes blocked.
- Injection canaries: signature detection in child results, directive-call refusal, echo alarm, durable security.jsonl.
- decision-store.ts: hash-chained per-session permission records (compaction-laundering mitigation); secret-guard records/re-verifies from disk.
- prompt-diet: per-section/skill token weight, $/month at measured session rate + blended $/Mtok, shingle duplication, stale-path detection.
- flight-extract (sanitized replayable fixtures) + counterfactual (direct-calling simulation with disclosed assumptions; honestly reports when code mode LOSES, e.g. K=1 scripts).
- price-index: real MCP handshake (stdio + HTTP) → schema weight per server; machine measured 514 tools ≈ 85k tokens; public artifact docs/mcp-token-price-index.md.
- Real-MCP bench: bench/fs-mcp-server.py (stdio JSON-RPC, fixture tree, destructive canary tool) — results-mcp.csv; u1 scan: 15x cheaper, 8x faster, direct 1/2 correct vs codemode 2/2.
- Multi-model bench: glm-5.3-flash / deepseek-v4.1-flash / sonnet-5.5 matrix — docs/bench-results-2026-11-28.md. Token win stable 4-5x on scans; $ win scales with model price; glm dropped 2/18 codemode accuracy (model-fitness routing motivated).
- Unsteered free arm: model chose code mode itself 18/18.
- mcp.json now has settings.projectServers: "allow" (for benchfs user-level server; documented trade-off).

## Update pass (2026-11-29): D2 + H5 + C3 + F1 done, live synced
- saved-runner.ts: `codemode.permissions` setting (passthrough default enforce / open audit-only), env CODEMODE_MANIFEST=off still overrides. LIVE (~/.pi/agent) is now the source of truth and was synced INTO the kit (kit copy had lagged behind live's canary v2: taint shingles + honeypot + namespaceCovers).
- Verified headless: fresh `pi --print` loaded the edited extension and ran ns-brief-prefetch with manifest `enforcing [*:read]` + dead-entry note. Exit clean.
- bench/analyze.py: cache columns + hit% added; verified against results-deepseek.csv. Fresh 4-tier rerun pending (no new spend this pass).
- F1 export: templates/claude-AGENTS-snippet.md, templates/claude-plugin-manifest.json (starting point — verify plugin fields against current Claude Code docs), templates/codex-instructions.md, bin/read-ledger.js (verified vs live ledger: 365 runs, 94.2% kept out; "(codemode)" bucket = ad-hoc scripts, by design).
- SECURITY.md: compaction-laundering now marked mitigated (decision store); stale "canaries not yet shipped" line fixed.
- Still open: E1 hints, E2 typed cheat sheets, B2 session batching, A6, F2 table refresh, fresh bench rerun, GitHub billing lock, landing-page gate FAILs.

## Update pass 2 (2026-11-29): E1 + E2 + B2 + F2 done, live verified
- E1 hints: saved-runner describeNamespace now returns `hint` from skills/code-mode-saved/hints/<ns>.md (first-party, ≤800 chars); tool errors point at the hint file ("propose the edit; user approves as a direct edit"). First hint shipped: codebase_memory_mcp.md. Verified headless: _hint-test returned hintSeen:true for codebase_memory_mcp.
- E2 cheat sheets: saved script gen-cheatsheet.js ({server}) emits a .d.ts-style names+descriptions sheet; save its output to hints/<ns>.md via a direct user-approved write. Verified: postgres sheet (13 tools).
- BUG FIX (found live): run_saved_script rejected args passed as a JSON string (every required @param looked missing). Runner now parses string args once and uses the object for validation AND ARGS. Verified: gen-cheatsheet with string args.
- B2 batching: scheduled-run.sh now takes N script/args pairs and runs them in ONE headless session. Verified: ns-brief-prefetch + gen-cheatsheet in one run, one summary line each.
- F2: README "Use in other agents" got the honest comparison table (Claude Code Code Mode outside-sandbox quote, OpenAI PTC, Anthropic ATU, Cloudflare, kit row = the only per-script dollar+cache ledger).
- Still open: A6 (ACP usage_update shape), fresh 4-tier bench rerun, repo-health/browser-fan-out recipes, GitHub billing lock, landing-page gate FAILs.
