# pi-codemode-kit

**Code Mode for the [pi](https://github.com/earendil-works/pi-coding-agent) coding agent** — the pattern where your agent stops calling tools one at a time and instead writes one script that chains, loops, and filters, returning only the summary.

## Lineage: who did what, 2025 → 2026

**2025 — the idea:**
- **Cloudflare, Sept 2025**: ["Code Mode: the better way to use MCP"](https://blog.cloudflare.com/code-mode/) — the founding post. "LLMs have seen a lot of code; they have not seen a lot of tool calls."
- **Anthropic, Nov 2025**: ["Code execution with MCP"](https://www.anthropic.com/engineering/code-execution-with-mcp) — the same idea, independently. Then (Nov 24, 2025) ["advanced tool use"](https://www.anthropic.com/research/advanced-tool-use) on the platform: **Programmatic Tool Calling**, **Tool Search**, and an MCP connector.

**2026 — the industry caught up:**
- **Cloudflare, Feb 2026**: put the pattern server-side — their entire 2,500-endpoint API exposed as two tools (`search()` + `execute()`) at ~1,000 tokens ([post](https://blog.cloudflare.com/code-mode-mcp/)), and open-sourced the **Code Mode SDK** in the Agents SDK, with official docs ([build a Code Mode MCP server](https://developers.cloudflare.com/agents/model-context-protocol/guides/build-codemode-mcp-server/), pattern guides, API reference).
- **Anthropic, Nov 2026**: shipped **Code Mode as an experimental opt-in in Claude Code** (v2.1.323, Nov 12, 2026 — JavaScript scripts calling tools in-session), with cloud-provider support (Bedrock, Google Agent Platform, Microsoft Foundry) in v2.1.331 and docs at [code.claude.com/docs/en/code-mode](https://code.claude.com/docs/en/code-mode).
- **The security milestone, Aug 2026**: Check Point Research [broke the runtime underneath Cloudflare Code Mode](https://research.checkpoint.com/2026/when-agentic-glue-melts/) — five memory-corruption bugs in `workerd`, two critical, sandbox escape + cross-tenant exposure. Fixed in production (workerd v1.20260619.1). This is why the kit ships a guard and an honest security section.

This kit is a production-hardened, self-measuring version of the pattern for the **pi** coding agent — pi had it built in before most harnesses; this packages the surrounding system (rules, recipes, saved-script runner, measurement, guards) that makes it pay off.

## What's in it

| File | What it does |
|---|---|
| `extensions/saved-runner.ts` | Registers a `run_saved_script` tool: recurring bulk scripts become first-class tool calls with params — zero script-authoring tokens on repeat work |
| `extensions/codemode-savings.ts` | Logs exactly what every codemode script kept **out** of the model's context (child payloads vs output) to `~/.pi/codemode-savings/savings.jsonl` |
| `extensions/secret-guard.ts` | Blocks tool access to user-level credential stores (`auth.json`, `.ssh`, publisher keys); asks before repo `.env`/`.pem`/`.key` access |
| `bin/code-mode-doctor` | One command: config sanity + cost trajectory + daily series + script usage + per-script savings |
| `skills/code-mode-recipes/` | 10 tested script skeletons (evidence chains, SQL filter→counts, fan-outs, SSH probes, fleet sweeps) with every production quirk documented |
| `skills/code-mode-saved/` | The saved-script library convention: working instances, fix-in-place rule, runner-executable |
| `templates/` | Generic `mcp.json` (all servers on `codemode` exposure) and the AGENTS.md rubric |

## Numbers from a real workspace (11 repos, production servers)

- **427 MCP tools → 0** in the prompt (schemas discovered on demand via `searchTools()`/`describeTool()`)
- **85–91% of tool payloads kept out of context** per bulk script (logged per run)
- **228 agent-written scripts in 3 days** after adding the rubric; median output **323 chars**
- One evidence chain: 1,924 chars of tool data in → 178 out
- End-to-end: **~50% cost reduction banked** on agent-heavy sessions — not the 99% you've seen; those are modeled per-step numbers (agent-swarm [rewrote their own post](https://www.agent-swarm.dev/blog/code-mode-token-savings) to say so)
- Saved scripts run as one tool call: **zero authoring tokens** on recurring tasks

## Install

Requirements: [pi](https://github.com/earendil-works/pi-coding-agent) ≥ 1.6, Node ≥ 22.

```bash
git clone https://github.com/YOUR_USER/pi-codemode-kit.git
cd pi-codemode-kit && ./install.sh
```

`install.sh` copies the extensions into `~/.pi/agent/extensions/`, the skills into `~/.pi/agent/skills/`, the doctor into `~/.pi/agent/bin/`, and prints the two config snippets to add (it never edits your config files itself).

Then start a new pi session and add the rubric from `templates/AGENTS-rubric.md` to your `AGENTS.md`. That's the highest-leverage part: the model only writes scripts when the rules tell it when to.

## The rules that make it work

```
Direct call:  1 call, or the result needs judgment/approval/irreversible write before the next step.
One script:   >10 items, any fan-out or loop, or a result >20 lines you'd filter anyway.
Keep direct:  destructive ops, per-call approvals, single judgment calls.
Save it:      when a script works and the task recurs, save the working instance.
```

## Security model (read this)

The sandbox (QuickJS) has **no network, no file system, no timers** — but scripts *wield the session's tools*, which means credential files are one `tools.read()` away. `secret-guard.ts` puts that boundary back: user-level credential stores are hard-blocked, repo secrets ask first. `node:vm` in saved-runner is a first-party convenience boundary, not a hard security boundary — only run scripts you wrote or reviewed. And know your runtime's CVE history: Check Point [escaped Cloudflare's V8 runtime](https://research.checkpoint.com/2026/when-agentic-glue-melts/) with memory-corruption bugs.

## Verify it works

```bash
~/.pi/agent/bin/code-mode-doctor   # config sanity + trajectory + savings
```

In a session: *"Use codemode to list every connected MCP server and ping the safe ones in parallel"* — one script, all servers, one summary.

## License

MIT
