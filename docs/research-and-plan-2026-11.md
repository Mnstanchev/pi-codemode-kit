# Code Mode — field research (November 2026) and improvement plan

Deep web research on the concept behind **pi-codemode-kit** (Code Mode / programmatic tool calling for MCP), conducted 2026-11-27. All sources fetched and read; raw page texts archived in `~/research/code-mode/`.

---

## Part 1 — The landscape as of November 2026

### The pattern went mainstream in 2026

The idea the kit implements — the agent writes **one program** that calls tools, instead of calling tools one by one and paying for every raw payload in context — is no longer niche. In roughly this order:

1. **Nov 2025 — Anthropic** publishes [*Code execution with MCP: Building more efficient agents*](https://www.anthropic.com/engineering/code-execution-with-mcp) (39 pts on HN): tool definitions + results can eat 50,000+ tokens before an agent starts; the fix is presenting tools as code APIs and letting the model write the glue. This is the canonical origin post.
2. **Nov 2025 — Anthropic [Advanced Tool Use](https://www.anthropic.com/news/advanced-tool-use)** (beta `advanced-tool-use-2025-11-20`): **Tool Search Tool** (`defer_loading: true` — tools discoverable on demand, loaded only when matched by regex/semantic search), **Programmatic Tool Calling** (`code_execution` tool), **Tool Use Examples**, `allowed_callers`. Anthropic also **acquired Stainless** (API/SDK generation) — a signal they see tool-schema-to-code as strategic.
3. **Sep 2026 — OpenAI** ships first-class **[Programmatic Tool Calling](https://developers.openai.com/api/docs/guides/tools-programmatic-tool-calling)** in the Responses API and **enabled by default** in the Agents API harness (an `exec` tool; existing tools callable from generated JavaScript). Their own guidance: use PTC when a stage has *predictable control flow* and can return a *small structured result*; use direct calls when each result needs fresh model judgment, approval, or citation preservation.
4. **Nov 2026 — Claude Code adds experimental Code Mode** (InfoQ, MarkTechPost): the dominant coding agent now chains tool calls in JavaScript natively.
5. **Cloudflare launches [Code Mode](https://blog.cloudflare.com/code-mode/)**: "give agents an entire API in 1,000 tokens" — the Agents SDK fetches an MCP server's schema and **converts it into a TypeScript API** with doc comments, executed in Workers (V8 isolates).
6. **Check Point Research**: [*When Agentic Glue Melts: Exploiting Cloudflare Code Mode and Workers*](https://blog.checkpoint.com/research/) — a published attack chain against Cloudflare's Code Mode (title captured via news feed Nov 2026; full text behind their blog nav). **Security of code-mode execution is now an active research topic.**

### Open-source implementations

| Project | Stars | What it is | Notable |
|---|---|---|---|
| [universal-tool-calling-protocol/code-mode](https://github.com/universal-tool-calling-protocol/code-mode) | ★1,727 | Plug-and-play TS library: MCP + UTCP tools via code execution (`CodeModeUtcpClient`, `callToolChain`) | Progressive tool discovery (`searchTools('github pull request')` → 3 tools instead of 500); Node.js **isolates** sandboxing; zero network/filesystem from sandbox |
| [Port of Context](https://portofcontext.com) | — | Open-source code mode in **Deno sandboxes** | Covered by The New Stack; positioned as the neutral open implementation |
| [gabe4coding/claude-code-mode](https://github.com/gabe4coding/claude-code-mode) | — | Claude Code **plugin** (marketplace install) | Best-in-class honest measurement: **same 30/30 correct answers at 43% lower cost per task** (Haiku 5.5, 5 runs/task); per-MCP-call **permission passthrough** ("your permissions still apply inside the program"); **hints system** (per-server, user-approved); **saved functions** (approved reusable programs); bench with deliberate traps (pagination, nested fields, >20k-char results); **output projection** cut duplicate calls 1.37 → 0.10/task |
| [cegersdoerfer/pi-ptc](https://github.com/cegersdoerfer/pi-ptc) | ★25 | **Direct competitor in pi**: PTC extension for pi-coding-agent, **Python** code calling tools as async functions | `code_execution` tool; clone+link install |
| [alexzhang13/spec-ptc](https://github.com/alexzhang13/spec-ptc) | ★234 | **Speculative** PTC (research): execute sub-calls *while the program is still being decoded* | ~2.4× end-to-end speedup, no async needed; MIT CSAIL, Aug 2026 |
| [maximhq/bifrost](https://github.com/maximhq/bifrost) | ★10,072 | AI/MCP gateway; replaced tool catalogs with code generation | "Agent tooling layer is standardizing on a pattern nobody named" (news headline) |
| daly2211/open-ptc, zeke-john/codecall, r33drichards/mcp-js, domdomegg/programmatic-mcp-prototype | ★22–44 | Small open PTC implementations | Pattern is easy to clone; moat is elsewhere |

### Adjacent approaches (competitors to the pattern itself)

- **Speakeasy [Dynamic Toolsets](https://www.speakeasy.com/blog/how-we-reduced-token-usage-by-100x-dynamic-toolsets-v2)**: progressive + semantic search over toolsets; **96% input-token / 90% total-token reduction, 100% success rates, constant token cost whether 40 or 400 tools** — at the price of **2–3× more tool calls**. Their framing: "you could build specialized code-mode environments… but those require engineering investment most teams don't have."
- **CLI-over-MCP**: [Apideck](https://www.apideck.com/blog/mcp-server-eating-context-window-cli-alternative) (137 pts HN: "much lower context consumption than MCP") and [blocks.ai](https://blocks.ai/blog/mcp-vs-cli-context-window-cost) ("26,000 tokens burnt before your agent reads the prompt"). blocks.ai's methodology is worth stealing: they measured **schema tokens at init** with Anthropic's `count_tokens` endpoint — deterministic, re-derivable in a minute.
- **MCP compression** (Atlassian), **Uber MCP Gateway** (management platform), **Playwriter** (Playwright MCP with 80% less context), **octri.dev** (267× context reduction for huge specs, Nov 2026), **Weavz** ("3 tools, not 12,000"), **serverless MCP** (Speakeasy v1).
- **[Bifrost](https://github.com/maximhq/bifrost)** + Cloudflare both replacing tool catalogs with code generation — the *gateway* layer is adopting the pattern.

### The research backdrop

- **[Context Rot](https://research.trychroma.com/context-rot)** (Chroma): performance degrades with input length even on trivial tasks (needle-in-haystack overstates long-context health; NoLiMa, AbsenceBench show real drops). Every payload you keep out of context is not just cost — it's **accuracy**.
- **MCP spec [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog)** is current; the protocol keeps growing (tasks, elicitation…), which keeps growing the "too many tools" pressure the kit addresses.

### Where pi-codemode-kit stands

**Already differentiated (keep, sharpen, measure louder):**
- **The savings ledger** — per-script `scriptChars/childChars/outputChars/keptOutChars` + cost trajectory + daily series. *Nobody in the field has per-script, continuous, honest measurement tied to real dollars.* claude-code-mode has a one-off bench; Speakeasy has vendor benchmarks; the kit measures the user's own traffic forever.
- Real-usage evidence: 228 agent-written scripts in 3 days, median 323 chars, ~50% end-to-end.
- secret-guard, saved-script library + `run_saved_script` as a first-class tool, recipes library, doctor.

**Gaps vs the field (ranked):**

| # | Gap | Who has it | Risk if not fixed |
|---|---|---|---|
| 1 | **Per-tool permission passthrough inside scripts** | claude-code-mode ("your permissions still apply") | Enterprise users can't adopt; every script is a blanket approval of every tool it touches |
| 2 | **True process/isolate sandbox story** | UTCP (Node isolates), Port of Context (Deno), claude-code-mode (separate process, no fs, CPU limit, network off) | kit's codemode sandbox is QuickJS in-process; a Check-Point-style writeup against kit would be credible |
| 3 | **Prompt-injection hardening narrative** | Check Point showed the attack against Cloudflare's implementation | The strongest attack surface of code mode: a malicious tool result becomes code the sandbox then executes with tool powers |
| 4 | **Reproducible public bench with traps** | claude-code-mode (30-task bench, headless, traps) | "Measured" badge rests on internal ledger only; no independent task-success benchmark |
| 5 | **Schema → typed API generation** | Cloudflare (MCP→TS with doc comments) | Agents write worse scripts against raw `searchTools`/`describe` JSON than against generated typed APIs |
| 6 | **Per-server hints system** | claude-code-mode (hints: formats, required args, limits — user-approved) | Agents misuse tools; retry loops burn the savings |
| 7 | **Provider-native PTC alignment** | Anthropic (defer_loading/code_execution), OpenAI (PTC default) | Where hosts implement PTC natively, a kit that only wraps MCP looks redundant; the kit should complement (measure, guard, save) not compete |
| 8 | **Cross-agent portability** | UTCP (any agent), claude-code-mode (Claude Code) | kit is pi-only; the rubric line helps pi workers but Codex/Claude Code workers get nothing |
| 9 | **Speculative execution** | spec-ptc (~2.4×) | Not core; research radar only |

---

## Part 2 — Improvement plan

Priorities: **P0 = credibility/safety blockers, P1 = differentiation, P2 = reach, P3 = radar.** Ordered so each step makes the next sellable.

### P0-1. Permission passthrough inside scripts (~1 day)
- In `saved-runner.ts`/codemode shim: every `ctx.executeTool` call from inside a script checks a per-script allowlist derived from the user's current permission state; un-allowed tool calls pause (or deny in non-interactive contexts — matching the secret-guard fail-open lesson).
- Ship behind a setting (`codemode.permissions: "passthrough" | "open"`), default `passthrough`.
- Verify: script calling a permission-gated MCP tool is blocked/asked; direct call unchanged.

### P0-2. Sandbox honesty + hardening (~2 days)
- Document precisely what the QuickJS sandbox does and does not isolate today (no fs/network of its own; tools wield session powers).
- Add the claude-code-mode-style outer layers where cheap: CPU/timeout already exist; add **output size caps** and **tool-call budget per script** (loop protection — a runaway script calling tools 500× is the DoS case Check Point-style research would flag).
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

## Source list (all read 2026-11-27)

Anthropic: [code-execution-with-mcp](https://www.anthropic.com/engineering/code-execution-with-mcp) · [advanced tool use](https://www.anthropic.com/news/advanced-tool-use) · OpenAI: [programmatic tool calling](https://developers.openai.com/api/docs/guides/tools-programmatic-tool-calling) · Cloudflare: [code mode](https://blog.cloudflare.com/code-mode/) · Check Point: *When Agentic Glue Melts* (title via news feed; full text not retrievable) · [UTCP code-mode](https://github.com/universal-tool-calling-protocol/code-mode) · [Port of Context](https://portofcontext.com) · [claude-code-mode](https://github.com/gabe4coding/claude-code-mode) · [pi-ptc](https://github.com/cegersdoerfer/pi-ptc) · [spec-ptc](https://alexzhang13.github.io/blog/2026/spec-ptc/) · [Speakeasy dynamic toolsets](https://www.speakeasy.com/blog/how-we-reduced-token-usage-by-100x-dynamic-toolsets-v2) · [Apideck CLI vs MCP](https://www.apideck.com/blog/mcp-server-eating-context-window-cli-alternative) · [blocks.ai MCP vs CLI](https://blocks.ai/blog/mcp-vs-cli-context-window-cost) · [octri 267×](https://octri.dev/blog/how-we-reduced-mcp-context-window-usage) · [Context Rot (Chroma)](https://research.trychroma.com/context-rot) · [MCP spec changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) · HN Algolia + GitHub search + Google News (story discovery).
