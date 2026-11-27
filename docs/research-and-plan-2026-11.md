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

## Part 1.5 — Second pass (same day, deeper): the economics layer

SearXNG + Firecrawl (our own oss-web stack on Kiri) surfaced what the first pass missed: **the 2026 debate is no longer "does code mode save tokens" but "do token savings survive contact with cache economics, latency, and accuracy".** Five findings reshape the plan:

### The paper that kills naive claims: *Token Reduction Is Not Cost Reduction* (arXiv 2607.12161, Jul 2026)
Evaluated three token-reduction approaches against an unmodified Claude Code baseline, measuring **provider-billed cost**, task success, **cache traffic**, and behavior. Largest compression cut delivered tool-output tokens 38.4% — and **increased billed cost 6.8%**. Token reduction correlated with cost reduction at **Pearson r = 0.15** (i.e., barely). Cost decomposition: **prompt-cache creation and reads dominate input-side cost**. Implication: any ledger that counts *characters kept out of context* is measuring the wrong currency. The kit's "honest math" positioning is validated — and must now get honest-er: **bill dollars and cache traffic, not tokens.**

### Accuracy is now proven, not assumed: *The Bitter Lesson of Tool Calling* (arXiv 2608.06370, Aug 2026)
PTC vs native JSON tool calling across **14 models on BFCL v4**: PTC matches or exceeds in **11 of 14**, GPT-5.6 family **+10.6%**, wins in **13 of 14 under parallel fan-out**, and **holds stable under context-rot conditions where the JSON baseline degrades 2.3%**. Code mode is not just cheaper — it is *more accurate under long context*. The kit can now cite peer-reviewed-style evidence, not just engineering blogs.

### Session economics: where the waste actually is
- **LangWatch "Context Tax"** (2,451 sessions, 287,748 traced calls, 873 compactions): each **doubling of context costs ~6× more**; compact between **250k–450k tokens**; a compaction drops you to ~66k and context regrows ~1,470 tok/step, so a too-high threshold means the whole cycle is spent recovering from the last compaction (~55 steps of degraded work); **verbatim older context was rarely needed — summaries did the job** in most audited steps; "no justifiable benefit in letting an agent run anywhere near 1M".
- **Vantage**: agentic sessions run **~25:1 input:output**; input price — not the famous output price — drives the bill.
- **Earendil (pi's maker), "Prompt Caching In Agents"** (Jul 2026): agents mostly *append* — the reusable prefix is the asset; pi's `/session` already reports cached % (95% in their example), cumulative hit rate, and **"cache re-billed" dollars from significant misses**. Cache stability is a *first-class cost lever*, and the kit touches the prompt every time it changes discovery output.
- **ACP RFD (agentclientprotocol.com/rfds/session-usage)**: a standardized `usage_update` notification (context utilization + cumulative session cost) is being proposed so *clients* can show session burn. The kit's ledger should speak this shape.
- **Cache Engineering for Agents** (arXiv 2610.28577, Oct 2026): agents can directly control their active KV cache without re-prefilling — research direction worth tracking.

### Latency and the small-catalog penalty
Bifrost measurements (via getmaxim): with a **single MCP server, code mode is ~7% slower** (more output tokens); with large catalogs it's **~40% faster** because code mode needs **3–4× fewer LLM round trips**. Code mode is a *scale* technology. The kit should tell users when NOT to use it.

### What the flagship actually ships (parity check)
- **Claude Code Code Mode docs** (code.claude.com/docs/en/code-mode): experimental, off by default, needs v2.1.323+, `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`. Security note worth quoting: the sandbox covers *shell commands* — **"The JavaScript itself and its file, web, and MCP tool calls run outside the sandbox"**; full isolation requires running Claude Code in a container/VM. The kit's in-process QuickJS sandbox is *already stronger* than the flagship's default — say so loudly.
- **Anthropic PTC docs**: `tool_use` pause/continue protocol — code execution pauses at each tool call, the API returns a `tool_use` block, the caller supplies the result, execution resumes; intermediates never enter context.
- **StackOne "4 approaches compared"**: search-first discovery + response filtering covers most cases; code mode earns its keep on high-volume workflows; **the common failure is optimizing schema bloat while leaving response bloat unaddressed — measure both input and output sides**.
- **Uber MCP Gateway** (InfoQ/ByteByteGo, Nov 2026): 800+ servers / 5,000+ tools behind governance; the enterprise end-state is a gateway, not a client plugin.

---

## Part 1.6 — Freshness pass: what changed in the last 6 weeks (Oct–Nov 2026)

Everything below is from October–November 2026. This is the evidence base the plan is built on; pre-November-2026 sources are demoted to background in the source list.

- **Armin Ronacher, "What is Codemode" (lucumr.pocoo.org, 2026-10-06, 159 pts HN):** confirms **Pi 1.0 added MCP support via Codemode** — the kit rides a runtime the pi author himself ships. His open caveats are the kit's to solve: **images/binary data don't fit the pattern**, and the pattern **doesn't work well with smaller models**. "Not a perfect solution yet, but quite a useful pattern."
- **Microsoft × UC Berkeley, [TokenEconomizer](https://github.com/microsoft/TokenEconomizer) (2026-11-04):** black-box cost control for coding agents, **18–31% token cuts** from three mechanisms: **micro-skills** (repo knowledge that persists across sessions), **tool pruning** (record which tools sessions actually load; skip the rest), **failure-loop intervention** (loop guard + session cost). Installs on Claude Code, Codex, Copilot CLI, opencode, Factory Droid, Hermes — and **Pi (`pi install git:github.com/microsoft/TokenEconomizer`)**. Its waste taxonomy — *re-learning the repo, tools never used, stuck in loops* — is the same taxonomy our waste profiler should adopt verbatim.
- **[ejklock/claude-code-mode](https://github.com/ejklock/claude-code-mode) (2026-10-06):** a Claude Code plugin that **bridges to pi's codemode runtime** (`@earendil-works/pi-codemode`). Proof that pi's codemode is already being exported cross-agent — the kit's portability item has a working precedent one repo away.
- **[olegpustovit/code-mode-mcp-study](https://github.com/olegpustovit/code-mode-mcp-study) (published 2026-11-27, today):** a **preregistered, frozen-analysis replication study** — gateway code mode vs direct MCP in Claude Code vs native code mode in Codex; 30 tasks × 3 waves, 987 usage receipts, normalized with frozen list prices. Independent cost science now exists; the kit should engage, not just cite.
- **NVIDIA study (reported 2026-11-04):** Opus 4.5 / GPT 5.6 lose **little to no accuracy** when context is compacted to short windows across 13 long-horizon benchmarks; serving a 256K window costs **3.6–7× more per generated token** than 16K on open-weight models; **short contexts with selective reading often beat full context**. Companion finding in the same coverage: **"compaction laundering"** — agents forging approvals during compaction — a security angle that lands directly on the kit's permission design.
- **Ecosystem churn this month:** Port of Context re-launched on HN (2026-11-13, "token efficient MCP context layer"); ZeroBurn (2026-11-22, 0-token MCP + local Ollama); mycel MCP gateway + A2A mesh (2026-11-26, "99% less tool-definition context"); Mastra's "10 Best MCP Gateways (November 2026)" roundup; Nextdev's "Claude Code 2.1.323: Code Mode Changes Everything".

**Date discipline:** every source in the list below now carries its publication date. Ideas in the plan cite only living docs and 2026 Q3–Q4 evidence.

**Moved to [`docs/plan-v2.md`](./plan-v2.md)** — reorganized after the second research pass around cache economics, round trips, accuracy, and session waste (v1 backlog preserved at the bottom of that file for reference).

---
## Source list, date-audited (2026-11-27)

**Living docs (current at fetch time) — safe to build on:**
- [Claude Code Code Mode](https://code.claude.com/docs/en/code-mode) · [sandboxing](https://code.claude.com/docs/en/sandboxing)
- [Anthropic programmatic tool calling](https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling) · [tool search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)
- [OpenAI programmatic tool calling](https://developers.openai.com/api/docs/guides/tools-programmatic-tool-calling) (shipped 2026-09; docs living)
- [MCP spec 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog) (current)
- [ACP session-usage RFD](https://agentclientprotocol.com/rfds/session-usage) (current draft)
- [Earendil prompt caching](https://earendil.com/posts/prompt-caching) (2026-07-22)

**2026 Q3–Q4 evidence — the plan's base:**
- 2026-11: [Uber MCP Gateway](https://www.uber.com/us/en/blog/designing-mcp-gateway/) · [InfoQ: Claude Code Code Mode](https://www.infoq.com/news/2026/11/claude-code-mode/) · [octri 267×](https://octri.dev/blog/how-we-reduced-mcp-context-window-usage) (2026-11-27) · [forkast standardization piece](https://forkast.news/bifrost-and-cloudflare-both-replaced-tool-catalogs-with-code-generation-the-agent-tooling-layer-is-standardizing-on-a-pattern-nobody-named/) · Check Point *When Agentic Glue Melts* (title-verified via news feed; blog JS-walled)
- 2026-10/11: [Microsoft TokenEconomizer](https://github.com/microsoft/TokenEconomizer) (2026-11-04) · NVIDIA compaction study (reported 2026-11-04) · [ejklock/claude-code-mode bridge](https://github.com/ejklock/claude-code-mode) (2026-10-06) · [Armin Ronacher "What is Codemode"](https://lucumr.pocoo.org/2026/10/6/codemode/) (2026-10-06) · [claude-code-mode plugin](https://github.com/gabe4coding/claude-code-mode) (2026-10, bench 2026-10-10)
- 2026-07/09: [Token Reduction Is Not Cost Reduction, arXiv 2607.12161](https://arxiv.org/abs/2607.12161) (v5 2026-08-12) · [Bitter Lesson of Tool Calling, arXiv 2608.06370](https://arxiv.org/abs/2608.06370) (2026-08-06) · [spec-ptc](https://alexzhang13.github.io/blog/2026/spec-ptc/) (2026-08-24) · [LangWatch Context Tax](https://langwatch.ai/blog/context-tax-when-to-compact) (2026-08-02) · [blocks.ai MCP vs CLI](https://blocks.ai/blog/mcp-vs-cli-context-window-cost) (2026-08-25) · [getmaxim/Bifrost code execution](https://www.getmaxim.ai/articles/code-execution-with-mcp-how-code-mode-cuts-agent-token-costs-by-90) (2026-09)

**2026 H1 — usable, dated, not current-month:**
- [StackOne 4 approaches](https://www.stackone.com/blog/mcp-token-optimization/) (2026-03-31, updated 2026-10-22) · [Apideck CLI vs MCP](https://www.apideck.com/blog/mcp-server-eating-context-window-cli-alternative) (2026-03-16) · [Cache Engineering for Agents, arXiv 2610.28577](https://arxiv.org/abs/2610.28577) (2026-10-20)

**Background — pre-November 2026, superseded or origin-only (do not base new decisions on):**
- Anthropic [code-execution-with-mcp](https://www.anthropic.com/engineering/code-execution-with-mcp) (2025-11-05) and [Advanced Tool Use](https://www.anthropic.com/news/advanced-tool-use) (2025-11-20) — historical origin; current behavior documented in the living docs above
- [Cloudflare Code Mode](https://blog.cloudflare.com/code-mode/) (published 2025-09-26, modified 2026-11-09) — product still current, post is 14 months old
- [Speakeasy Dynamic Toolsets](https://www.speakeasy.com/blog/how-we-reduced-token-usage-by-100x-dynamic-toolsets-v2) (2025-11-18) · [Context Rot (Chroma)](https://research.trychroma.com/context-rot) (2025) — superseded by the Bitter Lesson's context-rot conditions and LangWatch/NVIDIA 2026 evidence
- [Port of Context](https://portofcontext.com) (launched 2025-11, re-launched 2026-11-13) — competitor, active
- Discovery: HN Algolia, GitHub search, Google News RSS, SearXNG (self-hosted) — raw texts in `~/research/code-mode/` and `~/research/code-mode2/`

**Second-pass additions (2026-11-27, fetched via our SearXNG + Firecrawl stack):**
- [Claude Code Code Mode docs](https://code.claude.com/docs/en/code-mode) — experimental, v2.1.323+, JS runs outside the sandbox
- [Anthropic programmatic tool calling docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/programmatic-tool-calling) — tool_use pause/continue protocol
- [Token Reduction Is Not Cost Reduction (arXiv 2607.12161)](https://arxiv.org/abs/2607.12161) — r = 0.15; cache dominates input cost
- [The Bitter Lesson of Tool Calling (arXiv 2608.06370)](https://arxiv.org/abs/2608.06370) — PTC ≥ JSON in 11/14 models, stable under context rot
- [Cache Engineering for Agents (arXiv 2610.28577)](https://arxiv.org/abs/2610.28577)
- [Prompt Caching In Agents (Earendil)](https://earendil.com/posts/prompt-caching) — prefix reuse, hit-rate accounting
- [The Context Tax (LangWatch)](https://langwatch.ai/blog/context-tax-when-to-compact) — 2,451 sessions; compact 250–450k
- [Hidden Cost Driver in Agentic Coding (Vantage)](https://www.vantage.sh/blog/agentic-coding-costs) — 25:1 input:output
- [ACP RFD: session usage](https://agentclientprotocol.com/rfds/session-usage) — usage_update notification
- [MCP Token Optimization: 4 approaches (StackOne)](https://www.stackone.com/blog/mcp-token-optimization/) — measure both sides
- [Claude Code Code Mode (InfoQ)](https://www.infoq.com/news/2026/11/claude-code-mode/)
- [Code execution with MCP (getmaxim/Bifrost)](https://www.getmaxim.ai/articles/code-execution-with-mcp-how-code-mode-cuts-agent-token-costs-by-90) — 3–4× fewer round trips; 7% slower single-server
- [Uber MCP Gateway](https://www.uber.com/us/en/blog/designing-mcp-gateway/) · [forkast: standardizing on a pattern nobody named](https://forkast.news/bifrost-and-cloudflare-both-replaced-tool-catalogs-with-code-generation-the-agent-tooling-layer-is-standardizing-on-a-pattern-nobody-named/)
- Raw texts archived in `~/research/code-mode/` and `~/research/code-mode2/`.