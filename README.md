# pi-codemode-kit

**Code Mode for the [pi](https://github.com/earendil-works/pi-coding-agent) coding agent** — your agent stops calling tools one at a time and instead writes one script that chains, loops, and filters, returning only the summary.

## Architecture

```
model → writes ONE script (JavaScript) → sandbox
  ├─ sandbox: QuickJS isolate — no network, no file system, no timers
  ├─ tools: ALL MCP servers callable as functions, in parallel (Promise.allSettled)
  ├─ discovery: searchTools() / describeTool() / describeNamespace() — schemas on demand
  ├─ state: store() / load() across script calls; temp files for big payloads
  └─ return value only → model context
```

Four pieces:

1. **`codemode` sandbox** (pi built-in) — scripts wield the session's tools; every nested call still passes the permission gates. Nothing else reaches the world.
2. **Saved-script runner** (`run_saved_script` tool) — recurring bulk scripts become first-class tool calls with params. Zero script-authoring tokens on repeat work; nested calls stay out of the transcript.
3. **Measurement** (`codemode-savings` extension) — logs exactly what each script kept *out* of the model's context: child tool payloads vs the script's own output. Per-script, auditable, appended to a local ledger.
4. **Guard** (`secret-guard` extension) — hard-blocks tool access to user-level credential stores (`auth.json`, `.ssh`, publisher keys); asks before repo `.env`/`.pem`/`.key` access. The sandbox has no fs, but scripts *wield the session's tools* — this puts the boundary back.

Plus: **10 tested recipes** (evidence chains, SQL query→filter→counts, GitHub triage fan-out, SSH probes, fleet sweeps, classifier triage), a **saved-script library convention** (working instances, fix-in-place rule), and a **doctor** — one command that prints config sanity, cost trajectory, daily trend, and per-script savings.

## What you gain

| Without | With |
|---|---|
| Every MCP tool schema in the prompt | **0 schemas in prompt** — discovered on demand (a 263-tool server costs nothing until a script searches it) |
| Every raw tool result in context, re-read every turn | **85–91% of tool payload kept out of context** per bulk script, measured per run |
| Re-authoring the same script every session | **One tool call with params** for recurring work |
| Small context bloat + broken prompt cache | Stable, small context → high cache hit rates |
| Credential files one read away | Hard-blocked by the guard |
| "Is it actually saving money?" | **Per-script savings ledger + cost trajectory** — you see the number, not a claim |

Real-workspace reference point: an agent workspace with 11 repos, production servers, and 18 MCP servers measured 228 agent-written scripts in 3 days (median output 323 chars), ~50% end-to-end cost reduction on agent-heavy sessions, and per-step savings of 85–91% on bulk chains. Your numbers will differ — the point is the kit measures yours.

## How to use

### 1. Install

Requirements: [pi](https://github.com/earendil-works/pi-coding-agent) ≥ 1.6, Node ≥ 22.

```bash
git clone https://github.com/Mnstanchev/pi-codemode-kit.git
cd pi-codemode-kit && ./install.sh
```

The installer copies the extensions, skills, and doctor into `~/.pi/agent/` and prints the two config snippets to add. It never edits your config itself.

### 2. Enable codemode

In `~/.pi/agent/settings.json`:

```json
{
  "defaultTools": ["+codemode"],
  "codemode": { "inlineBudget": 1500 }
}
```

And put your MCP servers on `codemode` exposure — see `templates/mcp.example.json`. Every server gets a one-line `description` (that's what scripts see as intent and what search ranks by).

### 3. Add the rubric (highest leverage)

Paste `templates/AGENTS-rubric.md` into your `AGENTS.md`. The model only writes scripts when the rules tell it when to:

```
Direct call:  1 call, or the result needs judgment/approval/irreversible write before the next step.
One script:   >10 items, any fan-out or loop, or a result >20 lines you'd filter anyway.
Keep direct:  destructive ops, per-call approvals, single judgment calls.
Save it:      when a script works and the task recurs, save the working instance.
```

### 4. Work normally

Ask for anything with bulk work — *"trace the callers of this handler"*, *"which products have zero price"*, *"check all three servers"* — and the agent writes one script instead of twenty calls. For recurring tasks it calls `run_saved_script` by name.

### 5. Measure

```bash
~/.pi/agent/bin/code-mode-doctor
```

Config sanity, cost trajectory with daily trend, script usage, per-script savings. A `FAIL` line means config regressed — re-check before blaming the pattern.

## Security model (read this)

The sandbox (QuickJS) has **no network, no file system, no timers** — but scripts *wield the session's tools*, so credential files are one `tools.read()` away. `secret-guard.ts` puts that boundary back: user-level credential stores hard-blocked, repo secrets ask first. `node:vm` in saved-runner is a first-party convenience boundary, not a hard security boundary — only run scripts you wrote or reviewed. Know your runtime's CVE history before trusting it with tenant data.

## License

MIT
