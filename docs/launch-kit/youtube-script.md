# YouTube script — "I Measured Code Mode on My Own Agent Stack (Not 99%)"

Target: 8–10 minutes. Record at 1440p. Show the repo on screen early (URL card at 0:30).

## Hook (0:00–0:25)
[Screen: the hero chart]
"Your coding agent re-reads every tool result it has ever received — and pays
for the same bytes again on every turn. I measured what happens when you stop
that. It's not the 99% you've seen. It's better than that, and worse. Both
numbers matter."

## The problem (0:25–2:00)
[Screen: a real MCP config, 18 servers]
- Every tool schema in the prompt before any work starts (show a 263-tool server)
- Every tool result lands raw in context
- Re-read in full every turn (show the cost math on screen: payload × turns)

## The pattern (2:00–3:00)
[Screen: architecture diagram from the README]
- Model writes ONE script; sandbox runs it; only the return value enters context
- 30-second live proof: ask the agent to "list every MCP server and ping the
  safe ones in parallel" — one script, 16 servers, one summary

## The system (3:00–5:30)
[Screen: repo tree]
- The rubric (when to script vs direct call) — this is what changes behavior
- Recipes (10 tested skeletons, quirks documented)
- Saved scripts as first-class tools: run_saved_script — params in, summary out,
  zero authoring tokens on repeat work
- secret-guard: what the sandbox does NOT protect (credential files), fixed

## The honest numbers (5:30–7:30)
[Screen: doctor output + savings ledger]
- Per bulk script: 85–91% of tool payload kept out of context
- Median script output: 323 characters
- End-to-end: ~50% banked — and why the 99% posts are modeled per-step numbers
- Show the ledger: every script logs what it kept out

## Install + close (7:30–8:30)
[Screen: install.sh]
- 2 minutes, 4 files
- "Your numbers will differ. The point is that this kit measures yours."
- Repo link on screen; pin comment with the link

## Metadata

**Title:** I Measured Code Mode on My Own Agent Stack (Not 99%)
**Description (first 2 lines matter for search):**
Code Mode / programmatic tool calling, measured in a real agent workspace: 427
tool schemas → 0 in prompt, 85–91% of tool payloads kept out of context, ~50%
end-to-end cost reduction. Kit + install: https://github.com/Mnstanchev/pi-codemode-kit
**Tags:** code mode, codemode, mcp, mcp context window, programmatic tool
calling, tool calling, context window, token optimization, coding agent, ai
agents, context engineering, pi agent
**Shorts cut:** 45s — the fleet sweep demo only ("one script, 16 servers") with
the repo link pinned.
