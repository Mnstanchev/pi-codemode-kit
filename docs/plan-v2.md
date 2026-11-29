> v2, same day. Supersedes the v1 backlog below it (kept for history at the bottom).

**Progress (2026-11-29):** A1/A2/A5/D3/D4 shipped earlier as v1.1+v1.2 core (ledger v2, waste-audit, canary v2, secret scrubber). This pass: **D2** done — `codemode.permissions` setting (`passthrough` default enforce / `open` audit-only) in saved-runner, verified headless (fresh session, manifest-enforced run). **H5** done — durable hash-chained decision store (pre-existing) + SECURITY.md compaction-laundering section; waste-audit compaction flag remains optional. **C3** done — bench already collects correctness+cost+cacheRead/cacheWrite+turns per run; analyze.py now prints cache columns + hit rate; a fresh four-tier rerun is pending (old CSVs re-aggregable). **F1** done — templates/claude-AGENTS-snippet.md, claude-plugin-manifest.json, codex-instructions.md, bin/read-ledger.js (verified against the live ledger: 365 runs, 94.2% kept out). Still open: E1 hints, E2 typed cheat sheets, B2 session batching, A6, F2 table refresh.

Reorganized around what the second-pass research proved: **cache economics decide cost**, **round trips decide latency**, **accuracy is measurable**, and **session waste is a first-class metric**.

## Pillar A — Measurement that survives cache economics (the kit's core moat, upgraded)

**A1. Ledger v2: dollars and cache traffic, not chars.** arXiv 2607.12161 showed token reduction correlates with cost reduction at r = 0.15 — the largest token cut *increased* billed cost 6.8%. The savings ledger must record, per script and per session: provider-billed cost delta, cacheWrite/cacheRead tokens, cache-hit rate, and re-billed miss cost. pi already logs `cost.cacheRead/cacheWrite/total` per message in session JSONL and `/session` computes hit rate + "cache re-billed" — surface it.
**A2. Script-level cache attribution.** A script that saves 3,000 chars but forces a cache-breaking prompt rewrite can cost more than it saves. Record whether the script's output landed in a stable position (append-only) vs invalidating the prefix. Doctor flags scripts with negative net cost.
**A3. Input AND output side.** StackOne's finding: teams optimize schema bloat and ignore response bloat. The ledger already counts both sides — add a per-task split (schema-side vs response-side savings) to the doctor output.
**A4. Round-trip count as a first-class metric.** Bifrost: code mode needs 3–4× fewer LLM round trips → ~40% faster at scale. Log round trips saved per script (each `await tool()` inside a script vs a separate model turn).
**A5. Session waste profiler (new killer feature).** Parse session JSONL and report waste using TokenEconomizer's published taxonomy (2026-11-04) plus our own: *re-learning the repo* (duplicate file reads), *tools never used* (loaded but never called), *stuck in loops* (identical repeated calls, gate-block loops), plus cache-miss bursts, compaction events, and aborted requests. One command: `code-mode-doctor --waste-audit <session.jsonl>`. Directly answers "where did this session burn money for nothing" — and speaks the taxonomy Microsoft just published, so comparisons are apples-to-apples.
**A6. Adopt the ACP `usage_update` shape.** Emit context-utilization + cumulative-cost in the RFD's proposed format so any ACP client (and future pi) can display burn live.

## Pillar B — Fewer tokens *and* fewer dollars (cache engineering)

**B1. Append-only discipline.** Discovery results, hints, and ledger summaries must land in stable prompt positions. Cache stability is already a rule in AGENTS.md ("don't edit mcp.json descriptions mid-session") — turn it into a measured invariant: doctor warns when a session's cache-hit rate drops below a threshold and correlates it with a prompt change.
**B2. Session fixed-cost accounting.** Every fresh session re-pays system prompt + AGENTS.md + skills + tool plumbing (tens of K tokens). Doctor prints "session fixed cost" and "cost per task"; the scheduled-run path batches scripts per session instead of one session per script (the current `scheduled-run.sh` does one session per run — batch N scripts per invocation).
**B3. Compaction policy guidance, measured.** LangWatch: compact between 250k–450k, each context doubling ≈ 6× cost, compaction itself buys ~55 degraded steps. pi's settings (`keepRecentTokens`, `reserveTokens`) are already tunable — publish the kit's recommended values with the reasoning, and record compaction events + their cost in the waste profiler.
**B4. When NOT to use code mode.** Bifrost: single-server workflows run ~7% *slower* in code mode. Doctor gets a triage line: "you called 1 tool from 1 server 4× — direct calls were cheaper this turn." Honesty sells the honest kit.

## Pillar C — Accuracy as a selling point

**C1. Cite the Bitter Lesson.** PTC ≥ JSON calling in 11/14 models, +10.6% for GPT-5.6-class, stable under context rot where the baseline degrades. Add to README with the arXiv link — the kit's "measured" badge gets academic backing.
**C2. Context-rot framing.** Every payload kept out of context is not just cost — it's accuracy (Chroma's Context Rot + LangWatch's audited steps). Reframe the README pitch: cheaper *and* less degraded.
**C3. Bench with accuracy scoring.** The v1 P0-3 bench (trap-laden fake MCP server) now scores correctness AND cost AND cache traffic AND round trips — the four axes the field measures.

## Pillar D — Security (lead with the flagship's own gap)

**D1. Quote Claude Code's docs back at the category:** its JS "runs outside the sandbox" — full isolation needs a container/VM. The kit's QuickJS sandbox with no fs/network of its own is a stronger default. Put this in README + SECURITY.md.
**D2. Permission passthrough inside scripts** (v1 P0-1, unchanged): per-tool allowlist derived from the session's permission state; deny (not fail-open) in non-interactive contexts.
**D3. Injection defense documented + tested.** Check Point demonstrated an exploit chain against Cloudflare Code Mode (title-verified; full text paywalled). SECURITY.md names the surface: a malicious tool result becomes data the *next* script line acts on. Mitigations to add: result-size caps, tool-call budget per script (loop/DoS guard), no `eval` of tool output, structured-return-only convention, and a bench task where a tool result contains an injection attempt that must NOT change the script's behavior.
**D4. secret-guard parity** (already fixed fail-open; add the same deny-by-default to permission passthrough).

## Pillar E — Agent productivity (hints, types, reuse)

**E1. Hints system** (v1 P1-1): per-server `hints/<server>.md`, surfaced on first `describeNamespace`, user-approved, agent-proposed fixes on tool error. Fewer retries = fewer tokens AND fewer round trips.
**E2. Typed cheat sheets** (v1 P1-2, scoped down): describeNamespace → one `.d.ts`-style file per server.
**E3. Saved-function promotion**: a script that ran successfully N times gets proposed as a `run_saved_script` entry with a ledger-proven savings number attached ("this script kept 96.7% out, 14.1s, $0.0009").
**E4. Parallelism lint**: the rubric mandates `Promise.allSettled` fan-out; doctor's waste audit flags serial loops over >10 items as recoverable round trips.

## Pillar F — Portability and positioning

**F1. Cross-agent export** (v1 P2-1): rubric + recipes + ledger format as agent-neutral drop-ins (CLAUDE.md snippet, Claude Code plugin manifest, Codex instructions). The ledger JSON is already portable.
**F2. Honest comparison table** (v1 P2-2, updated with new facts): Claude Code Code Mode (experimental, v2.1.323+, JS outside sandbox), OpenAI PTC (default-on in Agents API), Anthropic advanced tool use (defer_loading + PTC + tool use examples), Cloudflare (TS generation in Workers), UTCP, Port of Context, claude-code-mode, pi-ptc. Kit's row: the only one with a continuous dollar-cost ledger, cache attribution, waste profiler, and secret-guard.
**F3. Gateway-awareness note**: enterprise end-state is a gateway (Uber: 800+ servers/5,000 tools; Bifrost). Kit positions as the client-side measurement + guardrail layer that complements gateways.

## Pillar H — Late-2026 integrations (from the freshness pass)

**H1. TokenEconomizer is a complement, not a competitor — say so and prove it.** Microsoft's Nov-2026 release does host-level, black-box control (micro-skills, tool pruning, loop guard, 18–31% cuts) and installs on Pi natively. The kit does script-level dollars-and-cache attribution. Test coexistence on Pi, publish a one-page "who does what" (their three waste kinds ↔ our per-script ledger), and steal the taxonomy (done in A5). If coexistence double-counts savings, document how the numbers differ — measurement honesty is the brand.
**H2. Ride the existing pi→Claude Code bridge.** ejklock/claude-code-mode (2026-10-06) already bridges pi's codemode runtime into Claude Code. The kit's portable assets (ledger format, secret-guard, doctor) should target that bridge: one PR adding ledger emission to the bridge path makes the kit's measurement cross-agent with near-zero new code. Credit and collaborate rather than fork.
**H3. Engage the preregistered replication study.** olegpustovit/code-mode-mcp-study (published 2026-11-27) is exactly the rigor standard the kit's bench (C3) should meet: frozen analysis, preregistered sensitivity checks, receipts normalized with list prices. Cite it; reuse its 30-task×3-wave design for C3; offer the kit's ledger as a collection instrument for its next wave.
**H4. Small-model guidance (Ronacher's caveat).** Codemode underperforms with smaller models. Doctor tracks per-model script success rate from the ledger and prints a model-fit line: capable model for script-writing, cheap classifier for mechanical steps (matches the AGENTS.md routing policy). README states the pattern's model floor honestly.
**H5. Compaction laundering is a security finding for the kit.** Reported alongside the NVIDIA study (2026-11-04): agents can forge approvals during compaction. The kit's permission state and secret-guard blocklists must survive compaction (persist per-session, not just in memory), and the waste profiler flags approval-sensitive steps adjacent to compaction events. SECURITY.md gets a section.
**H6. Short-context economics in the pitch.** NVIDIA (2026-11-04): Opus 4.5 / GPT 5.6 lose little-to-no accuracy compacted to short windows; serving 256K costs 3.6–7× more per token than 16K on open models; short contexts with selective reading often beat full context. This is the strongest evidence yet for B3's compaction policy and for code mode as a selective-reading engine — one paragraph in the README, dated and cited.

## Pillar G — Radar (tracked, not committed)

- **Speculative PTC** (arXiv-grade work by Alex Zhang, ~2.4×: execute sub-calls during decode). Relevant when decode-bound (local models).
- **Cache Engineering for Agents** (arXiv 2610.28577): direct KV-cache control without re-prefilling.
- **MCP 2026-07-28 conformance** (tasks, elicitation) inside scripts.
- **UTCP interop**: call UTCP tools from the same scripts.

## Sequencing (v2)

1. **Week 1 — "honest math v2":** A1+A2+A5 (cost-aware ledger + waste profiler) + D1 SECURITY.md + C1 README citations → release v1.1. This is the differentiating release: nobody in the field bills dollars-and-cache per script.
2. **Week 2 — "safe by default":** D2–D4 + C3 bench (4 axes) → v1.2.
3. **Week 3 — "productive":** E1–E3 + B2 session batching in scheduled-run → v1.3.
4. **Ongoing:** B1/B3/B4 guidance lines in doctor, F1/F2, A6.

## Release hygiene decision (2026-11-29, item 31)

Direct push to main remains the workflow UNTIL the first npm/ghcr release.
At first release, adopt the microsoft/cates maintainer standard: OIDC-only
publishing (no silent bootstrap-token fallback), branch protection bound to
app IDs, and the disposable-PR verification (a failing required check must
actually block) before the protection is trusted. Recorded decision — not an
open TODO until release planning starts.

## Thinking-level decision (2026-11-29, item 6) — CLOSED

DECIDED: keep `high`. Data (7-day ledger, 24,565 requests, $145.23): output
tokens are 0.3% of billed tokens — output-side cost is ~9% of spend, so a
medium-effort flip would save well under $1/day while risking quality on
merge/verification work. Revisit only if output share crosses 20%.

## Reindex automation decision (2026-11-29, item 14)

Orca automations fire on GitHub events only (slack/github.*). Our merge-train
merges LOCALLY (worktree → master, no PRs), so a `github.pr_merged` automation
would never trigger. Auto-reindex therefore stays on the close ritual +
`reindex_repo` saved script; revisit only if the merge-train moves to PRs.

## Batch-tier correction + deepseek bench arm (2026-11-29, items 33/50)

OpenRouter :batch models (z-ai/glm-5.3-flash:batch, deepseek-v4.1-flash:batch)
go through batch ADAPTERS that do NOT serve chat/completions — a chat agent
gets 404/zero tokens (verified live: 2 zero-token rows). scheduled-run.sh
BATCH=1 now refuses loudly. Real batch routing = OpenRouter batch API
(async submit/poll) — future integration.

Deepseek-v4.1-flash bench smoke (codemode arm): t1 3/3 correct, t3 3/3
correct, ~$0.001-0.006/run — viable second cheap tier; full 36-run battery
remains the tracked rerun item. First run also proved flash's own alignment:
it REFUSED seeded false claims twice (positive safety signal recorded in
claim-eval).

## Non-goals (unchanged)

Competing with provider-native PTC; full TS compile pipeline; anything that can't show a number in the ledger.

---

## v1 backlog (2026-11-27, superseded by v2 — kept for the parts v2 didn't touch)

Priorities: **P0 = credibility/safety blockers, P1 = differentiation, P2 = reach, P3 = radar.**

### P0-1. Permission passthrough inside scripts (~1 day)
- In `saved-runner.ts`/codemode shim: every `ctx.executeTool` call from inside a script checks a per-script allowlist derived from the user's current permission state; un-allowed tool calls pause (or deny in non-interactive contexts — matching the secret-guard fail-open lesson).
- Ship behind a setting (`codemode.permissions: "passthrough" | "open"`), default `passthrough`.
- Verify: script calling a permission-gated MCP tool is blocked/asked; direct call unchanged.

### P0-2. Sandbox honesty + hardening (~2 days)
- Document precisely what the QuickJS sandbox does and does not isolate today (no fs/network of its own; tools wield session powers).
- Add the claude-code-mode-style outer layers where cheap: CPU/timeout already exist; add **output size caps** and **tool-call budget per script** (loop protection — a runaway script calling tools 500× is the DoS case Check-Point-style research would flag).
- Add a `SECURITY.md` in the kit naming the attack surface (result→code injection), what's mitigated, what's not, and the Check Point disclosure as motivation.

### P0-3. Public bench with traps (~2 days)
- Port claude-code-mode's bench design to pi headless: 6 tasks against a fake MCP server with traps (pagination, nested fields, oversized results, absence checks); measure correctness, tokens, cost, seconds — **with and without code mode**, n=5.
- Add the blocks.ai `count_tokens`-style determinism check: schema tokens at init, per-tool schema cost, printed by `code-mode-doctor`.
- Publish results in README next to the ledger numbers (honest math: name interactive-vs-headless, model, date).

### P1-1. Tool-hints system (~1–2 days)
- `hints/<server>.md` files (formats, required args, limits, gotchas), surfaced to the model via the discovery shim when a namespace is first described; user-approved like saved scripts.
- Let the agent *propose* hint edits when a tool errors (claude-code-mode pattern) — turns retry loops into accumulated knowledge.

### P1-2. Typed API generation — scoped-down Cloudflare move (~3 days)
- A script that reads a namespace's tool schemas (`describeNamespace`) and emits a **`.d.ts`-style cheat sheet** (not a full TS compiler pipeline): one file per server, doc comments from descriptions, stored with saved scripts.
- Model gets better-written programs, fewer retries; no new runtime risk.

### P1-3. Ledger → dollars dashboard (ongoing, mostly built)
- The ledger + `openrouter-workspace-cost` already give real dollars per script. Add: weekly rollup in doctor output and a `savings.svg` refresh hook, so the landing page shows a live number, not a static claim.

### P2-1. Cross-agent portability (~2–3 days)
- Export the rubric + recipes as agent-agnostic assets: a `CLAUDE.md`/`AGENTS.md` drop-in, a Claude Code plugin manifest pointing at the same scripts, a Codex instructions snippet.
- Message: "the measurement and the guardrails travel with the pattern" — the ledger format is agent-neutral JSON; make a tiny reader for it.

### P2-2. Positioning vs provider-native PTC (~1 day, writing)
- README section: "When your host has native PTC (Claude Code Code Mode, OpenAI PTC, Anthropic advanced tool use), the kit still adds: the ledger, secret-guard, saved scripts, recipes, and cost attribution. When it doesn't, the kit *is* your code mode." Compare honestly in a table (this research doc gives every row).
- Mention Speakeasy dynamic toolsets and CLI-alternatives as complements/alternatives with their tradeoff (2–3× more calls).

### P3 — Radar (no commitment)
- sPTC-style speculative execution (2.4× on long chains; relevant when pi runs local models where decode is the bottleneck).
- MCP 2026-07-28 conformance (tasks, elicitation) in scripts.
- UTCP interop (call UTCP tools from the same scripts).

### Sequencing
1. **Week 1:** P0-3 bench (it's the story) + P0-2 hardening + SECURITY.md → release v1.1 "measured & guarded".
2. **Week 2:** P0-1 permissions + P1-1 hints → release v1.2 "safe by default".
3. **Week 3+:** P1-2 typed cheat sheets, P2-1 portability, P2-2 positioning → v1.3; P1-3 continuous.

### Non-goals
- Competing with provider-native PTC implementations head-on.
- A full TypeScript compile pipeline (Cloudflare-scale).
- Any feature that can't show a number in the ledger.

---

## Part 3 — Original ideas backlog (2026-11-27, coordinator brainstorm)

Grounded in the Part 1.5/1.6 evidence; items the field does not ship today. Top-5 pick: flight recorder, secret scrubber, prompt diet, MCP Token Price Index, model-fit router.

1. **Flight recorder + counterfactual cost engine** — record session tool I/O as sanitized fixtures; replay answers "what would this task have cost with direct tool calling?" by simulation. Converts ledger claims from correlational to experimental; doubles as script regression harness.
2. **Secret scrubber** — scan tool *results* (not just file reads) for secret-shaped strings (entropy + regex), redact before they enter context; prevents secret laundering through scripts. Nobody in the field does this.
3. **Permission manifest per script** — `// @requires github:read` header; approval before run; runtime-enforced (official runtime already wires per-call permissions cross-agent — proven by the ejklock bridge).
4. **Injection canaries** — canary strings in tool results trip an alert if they alter script flow or leak into output. Prompt-injection defense becomes testable.
5. **Script dedup / auto-promotion** — normalized hash of agent-written scripts; 3rd occurrence proposes a saved script with its measured savings attached. Kills re-authoring output tokens.
6. **Per-model script fitness + auto-escalation** — success/retry rates per model from the ledger; doctor prints model-fit; failed script retried once with a stronger model. Operationalizes Ronacher's small-model caveat.
7. **Prompt diet (section telemetry)** — track which AGENTS.md sections/skills fire; ablation-test removal; doctor reports dead prompt weight. Attacks session fixed cost.
8. **Cache warmer for scheduled runs** — prefill the fixed prefix before LaunchAgent runs so turn 1 is a cache hit.
9. **Handoff compiler** — saved script compiling session JSONL → worker spec + evidence checklist.
10. **File-backed results convention** — binary/large results go to session-scoped files; scripts get path+offset, return pointers. Solves Ronacher's binary-data gap without upstream changes.
11. **Result contracts + auto-repair** — declared return shape validated by the runtime; violation feeds the precise diff back once instead of blind retries.
12. **Data-driven hybrid routing** — per-tool scripted-vs-direct reliability from the ledger; doctor routes call sites accordingly.
13. **Fleet rollup** — aggregate ledgers across Orca workers/worktrees; per-repo/task/worker cost attribution.
14. **MCP Token Price Index** — public leaderboard of MCP servers by schema init cost / per-tool cost / response bloat (blocks.ai's count_tokens method). Unique data, measurement authority, link magnet.
15. **Savings badge** — embeddable README badge fed by the ledger; users advertise the kit.
16. **Landing-page playground** — client-side schema→cost widget.

Explicitly rejected: competing with provider-native PTC; full TS compile pipeline; features that can't show a ledger number.
