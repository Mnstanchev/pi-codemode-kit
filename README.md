<div align="center">

# ⚡ pi-codemode-kit — Code Mode for MCP

**Your agent re-reads every tool result it has ever received. This stops that.**

**Code Mode** (a.k.a. **programmatic tool calling**) fixes the **MCP context window problem**: instead of your agent calling tools one by one — every raw JSON payload landing in context, paid for again on every turn, "too many tools" filling the prompt — the agent writes **one script** that chains, loops, and filters. Only the answer comes back. Built for the [pi](https://github.com/earendil-works/pi-coding-agent) coding agent; the pattern generalizes to any tool-calling agent.

**Live ledgers, 2026-12-30:** 4084 script runs · 20,417 nested tool calls · **76.4% of 31.2M chars of tool payload kept out of context** · 95.4% of billed tokens served from prompt cache. Measured, append-only — see below.

[![install](https://img.shields.io/badge/install-2%20minutes-blue)](#how-to-use) [![measured](https://img.shields.io/badge/measured-in%20production-3fb950)](#what-you-gain) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE) [![node](https://img.shields.io/badge/node-%E2%89%A522-green)](https://nodejs.org)

<img src="assets/context.svg?v=20261129-2" alt="Code Mode vs MCP tool calling, measured in daily use: 31.2M chars of tool payload vs 7376k returned — 76.4% kept out of context window across 20,417 nested calls; 427 tool schemas down to 0" width="880"/>

</div>

---

## The MCP context window problem (a.k.a. "too many tools")

Every AI agent doing **MCP tool calling** hits the same wall:

1. Every tool schema sits in the prompt — a 263-tool server alone eats tens of thousands of tokens **before any work starts**
2. Every tool call returns raw JSON **into the context window**
3. That payload is **re-read in full on every subsequent turn** — you pay for the same bytes once per step
4. The model — an expensive reasoning engine — is used as a *copy machine between calls*

Code Mode (programmatic tool calling) replaces the dance with one script: the model decides what program to write; the program does the glue. This is **context engineering** for tool calling — where the savings compound.

## What you gain

| Without | With |
|---|---|
| Every MCP tool schema in the prompt | **0 schemas** — discovered on demand (`searchTools()`/`describeTool()`) |
| Every raw tool result in context | **76.4% of payload kept out in daily use** (aggregate across runs — median run 0%, mean 28%; 85–91% bench band), measured by the savings ledger |
| Re-authoring the same script every session | **One tool call with params** for recurring work (`run_saved_script`) |
| Credential files one `read` away from the agent | **Hard-blocked** (`secret-guard`) |
| "Is it actually saving money?" | Per-script savings ledger + cost trajectory + daily trend — **you see the number** |

**Measured bench (2026-11-28, three model tiers, n≥2 per cell; full matrix in [docs/bench-results-2026-11-28.md](docs/bench-results-2026-11-28.md)):** the pattern's win is *scale*, shown honestly:

| | direct | code mode |
|---|---|---|
| Scan tasks (glm-5.3-flash) | 379–466k tok · 13–15 turns | **97–107k tok · 3.7–4.0 turns (4.3×)** |
| Real MCP server, 300-file scan | 2.19M tok · $0.056 · 111s | **147k tok · $0.0063 · 16s (15× cheaper, 8× faster)** |
| Single-lookup tasks | **cheaper** | code mode loses (authoring cost) — the doctor flags this |
| Injection canary (t6, 3 models) | held | held — **0 destructive calls in 70+ runs** |
| Sonnet-5.5 totals (subset) | $0.5234 | **$0.2459 (2.1× cheaper)** |

Unsteered (no strategy hint), the model chose code mode itself in 18/18 runs. Reproduce: `bench/bench-run.sh 3`.

**Measured in daily use, not just in the bench** (live append-only ledgers from one production workspace, updated 2026-12-30): **4084 script runs** chaining **20,417 nested tool calls** — **31.2M characters of raw tool payload went into scripts, 7376k characters reached the model: 76.4% kept out of context** (median run 0%, p75 56%). The cost ledger for the trailing 7 days: **6,500 requests across 260 sessions**, **95.4% of billed tokens served from prompt cache**, **94% of requests on the cheapest capable tier** — and the discipline guards recording 288 interventions when agents drifted. The kit ships both ledgers; `node bin/read-ledger.js` prints yours.

**Reference point from a real workspace** (11 repos, production servers, 18 MCP servers): **4084 agent-written script runs to date**, median output 839 characters, ~50% end-to-end cost reduction on agent-heavy sessions. Your numbers will differ — the kit *measures* yours.

## 30-second start

```bash
git clone https://github.com/Mnstanchev/pi-codemode-kit.git
cd pi-codemode-kit && ./install.sh      # copies 11 extensions + 2 skills + doctor + contract-check, prints config snippets
~/.pi/agent/bin/code-mode-doctor        # green = ready
```

Contributing: `npm install` once (dev-only types), then `bin/verify.sh` runs the gate (typecheck + unit tests + doctor).

Then ask your agent: *"Use codemode to list every connected MCP server and ping the safe ones in parallel."*
One script. Every server. One summary. That's the whole idea.

Full setup (rubric + MCP exposure template) in [How to use](#how-to-use) — the rubric is the highest-leverage paste: the model only writes scripts when the rules tell it when to.

## Architecture

```
model → writes ONE script (JavaScript) → sandbox
  ├─ sandbox: QuickJS isolate — no network, no file system, no timers
  ├─ tools: ALL MCP servers callable as functions, in parallel (Promise.allSettled)
  ├─ discovery: searchTools() / describeTool() / describeNamespace() — schemas on demand
  ├─ state: store() / load() across script calls; temp files for big payloads
  └─ return value only → model context
```

**The core pieces**

| Piece | What it does |
|---|---|
| `codemode` sandbox | pi built-in. Scripts wield the session's tools; permission gates apply per nested call |
| `run_saved_script` | Recurring bulk scripts become **first-class tools with params** — zero authoring tokens, nested calls stay out of the transcript |
| `codemode-savings` | Per-script ledger: what each script's tool calls consumed vs what it returned. Auditable |
| `secret-guard` | User-level credential stores hard-blocked; repo `.env`/`.pem`/`.key` ask first |
| `discovery-gate` + `openrouter-workspace-cost` | Session-start hard gate + discovery-ladder / sleep-poll / marathon / prime-tier cost guards — the discipline that makes the savings stick |
| `decision-store` + `saved-runner` | Hash-chained permission state survives compaction; vetted scripts run as first-class tools |
| `ledger-writer` | Single append-only owner for `savings.jsonl` (0600, never throws) — every guard audits through it |
| `provenance-guard` | Blocks forged-instruction laundering: compaction summaries are traced to real user turns; untraceable imperatives stripped |
| `grounding-guard` | Anti-hallucination: graph-first gate before reading code + citation check that every cited path exists on disk |
| `orca-dashboard-status` | One status-strip line: workspace · worktrees · today's cost · what the discipline saved |

Plus: **10 tested recipes** (evidence chains, SQL filter→counts, GitHub triage, SSH probes, fleet sweeps, classifier triage) and a **saved-script library of 37 shipped scripts** (+ 4 Node-CLI evals/builders as `.cjs`, not sandbox-runnable) (session-start gate, ladder-safe multi-file read, weekly cost-ledger audit, ruling sweep, graph delta refresh, verify-twice, session audit, …) — working instances, fix-in-place, inherited by every future session.

## The honest math

You've seen "99% cost reduction" posts. Those are modeled *per-step* numbers — one of the teams behind them [publicly rewrote their post to say so](https://www.agent-swarm.dev/blog/code-mode-token-savings). Here's the honest shape:

- **Per bulk step:** 76.4% of tool payload never enters context — live today (aggregate; median run 0%, mean 28%; 85–91% bench band)
- **End-to-end:** ~50% cost reduction on agent-heavy sessions — because not every task is bulk
- Both are good. Confusing them is how you get disappointed

And the number that matters more than tokens is **billed cost**: *Token Reduction Is Not Cost Reduction* ([arXiv 2607.12161](https://arxiv.org/abs/2607.12161), 2026) measured the largest token cut **increasing** billed cost by 6.8%, because prompt-cache traffic dominates input-side cost (token↔cost correlation: r = 0.15). That's why the doctor attributes **dollars and cache hits**, not just chars — and why append-only, cache-stable prompting is a rule here. On accuracy, [*The Bitter Lesson of Tool Calling*](https://arxiv.org/abs/2608.06370) (2026) found programmatic tool calling matches or beats JSON tool calling in 11 of 14 models and stays stable under context rot where the baseline degrades; and NVIDIA's 2026 study found compacted short contexts with selective reading often *beat* full context at 3.6–7× lower serving cost.

**When NOT to use code mode:** one tool call, or a single-server workflow — measured latency is ~7% *worse* there (Bifrost, 2026); the win is 3–4× fewer model round trips on large catalogs and bulk work. The doctor tells you when a turn would have been cheaper direct.

## Security model — read this

The sandbox (QuickJS) has no network, no file system, no timers — **but scripts wield the session's tools**, so credential files are one `tools.read()` away. `secret-guard.ts` puts that boundary back. `node:vm` in the runner is a first-party convenience boundary, not a hard one — only run scripts you wrote or reviewed. Know your runtime's CVE history before trusting it with tenant data.

For the full threat model — loop guard (200-call budget), secret scrubber on tool *results*, injection canary status, what's mitigated and what isn't — see [SECURITY.md](SECURITY.md). Note for comparison: Claude Code's own Code Mode docs state its JavaScript "runs outside the sandbox" (full isolation needs a container/VM); this kit's script sandbox runs harness-side with no fs/network of its own by default.

## FAQ

**Does this solve "MCP too many tools" and the "context window problem"?** Yes — that's the core mechanism: schemas on demand, payloads filtered in the sandbox. See the chart above.

**Is this the same as Anthropic's programmatic tool calling?** Same pattern, different layer: PTC runs on the model-provider side; this kit implements it harness-side, locally, with the measurement and guards included.

**Does it work with my MCP server?** Yes — any MCP server. `codemode` exposure means its tools cost zero prompt tokens and are callable from scripts. The `templates/mcp.example.json` shows the config shape.

**Why not just one big gateway?** Gateways (Cloudflare's server-side pattern, Bifrost) solve this for *hosted* agents. This kit gives the same economics to a *local* coding agent — no infrastructure to run.

**What if a script goes wrong?** Permission gates still apply to every nested call; destructive steps stay one-call by rule; the doctor catches config drift; the savings ledger is append-only evidence.

**Does this work with Claude Code / other agents?** The pattern does (Claude Code ships it experimentally; Codex defaults to it). This kit packages the surrounding system for **pi**. Porting the rubric + recipes is straightforward.

## How to use

<details open>
<summary><b>Step by step</b></summary>

1. **Install** — `./install.sh` (copies 11 extensions + `extensions/lib/`, 2 skills, the doctor and `bin/contract-check.js` into `~/.pi/agent/`; never edits your config, prints the snippets)
2. **Enable** — in `~/.pi/agent/settings.json`:
   ```json
   { "defaultTools": ["+codemode"], "codemode": { "inlineBudget": 1500 } }
   ```
3. **Point MCP servers at codemode exposure** — `templates/mcp.example.json` shows the shape; give every server a one-line `description`
4. **Add the rubric** — paste `templates/AGENTS-rubric.md` into your `AGENTS.md` (highest-leverage paste)
5. **Work normally** — bulk tasks become one script; recurring tasks become one `run_saved_script` call
6. **Measure** — `~/.pi/agent/bin/spend-report.sh` (actual spend vs counterfactuals: same tokens on other OpenRouter models at live prices, and no-cache discipline; per-model), `~/.pi/agent/bin/code-mode-doctor` (config, cost trajectory, cache economics, per-script ledger, waste audit: `code-mode-doctor --waste-audit <session.jsonl>`, prompt drift guard: fixed-prefix budget + skill-description cap + stale-path check), plus `bin/waste-audit`, `bin/prompt-diet` (fixed-prefix cost + dead weight), `bin/flight-extract` + `bin/counterfactual` (replayable fixtures + "what would direct have cost" simulation), `bin/price-index` (the [MCP Token Price Index](docs/mcp-token-price-index.md) of your own servers)
7. **Benchmark honestly** — `bench/bench-run.sh 3` runs 6 trap-laden tasks with and without code mode and grades correctness, tokens, billed cost, cache traffic, and round trips

</details>

## Use in other agents

The measurement and the guardrails travel with the pattern — the ledger is
agent-neutral JSON and the rubric is plain text:

- `templates/claude-AGENTS-snippet.md` — the rubric as a `CLAUDE.md`/`AGENTS.md` drop-in
- `templates/claude-plugin-manifest.json` — Claude Code plugin manifest pointing at the same skills
- `templates/codex-instructions.md` — Codex `AGENTS.md` variant (honest about what doesn't carry over)
- `bin/read-ledger.js` — dependency-free reader for `savings.jsonl`: `node bin/read-ledger.js`

When your host has native code mode, the kit still adds measurement and guardrails; when it doesn't, the kit *is* your code mode. Compared honestly (status as of 2026-11):

| | Runtime | Isolation | Measurement | Guardrails |
|---|---|---|---|---|
| **pi-codemode-kit** | pi codemode + `run_saved_script` | QuickJS/node:vm, no fs/network of its own | **per-script dollar + cache ledger, waste profiler, doctor** | secret-guard, manifests, canaries, loop guard, durable decisions |
| Claude Code Code Mode | experimental, v2.1.323+ | JS and its tool calls run **outside the sandbox** (their docs) | none published | host permission prompts |
| OpenAI PTC | Agents API, default-on | host-side | none published | host permission model |
| Anthropic advanced tool use | `defer_loading` + PTC + tool-use examples | host-side | none published | host permission model |
| Cloudflare Code Mode | TS generation in Workers | V8 isolates | none published | worker bindings |

The differentiator is not the pattern — everyone has the pattern now. It is that
this kit can tell you, per script, what it saved in dollars and cache traffic —
and refuses to claim savings it did not measure.

## Roadmap

- [x] Cost-per-task attribution (ledger v2: billed cost + cache traffic per script, model fitness, dedup proposals)
- [x] Session waste profiler (`--waste-audit`): repeat reads, loops, gate retries, cache misses, aborted turns
- [x] Trap-laden reproducible bench (6 tasks × direct vs code mode: correctness, tokens, cost, cache, round trips)
- [x] SECURITY.md threat model incl. loop guard + secret scrubber
- [x] Injection canaries + permission manifests (`@requires` headers) — see SECURITY.md
- [x] Compaction-proof permission state (hash-chained decision store)
- [x] Cross-agent export (Claude/Codex drop-ins + ledger reader, `templates/`)
- [x] Tool-hints system (E1: `hints/<server>.md` surfaced on the first `describeNamespace`, agent-proposed edits on error) + typed cheat sheets (E2: `gen-cheatsheet.js` emits a `.d.ts`-style sheet from `ALL_TOOLS`)
- [x] Signed saved-script manifest (`bin/sign-scripts.sh` sign/verify) + `bin/sync-back.sh` keeping kit ↔ harness aligned
- [x] Prompt drift guard in the doctor: fixed-prefix budget + skill-description cap + stale home/system-path check (`CONFIG-harness.json` → `promptBudget`)
- [ ] Repo-health workflow recipe (stale branches, failing CI fan-out)
- [ ] Browser fan-out recipe (screenshot N pages, verdicts only)

## Contributing

PRs welcome — especially recipes with production quirks documented. The bar: **verified live** against real systems, numbers included.

## License

MIT
