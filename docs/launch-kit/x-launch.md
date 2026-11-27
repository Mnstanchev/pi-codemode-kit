# X launch thread (post Tue–Thu, 9–11am US East; links only in replies)

## Tweet 1 (pin after posting; attach assets/context.svg exported as PNG)
Your agent re-reads every tool result it has ever received.

You pay for the same bytes once per turn — plus every MCP tool schema, before any work starts.

I measured what happens when you stop that. Not 99%. Something better and worse:

## Tweet 2
The pattern (Code Mode, a.k.a. programmatic tool calling):

the agent writes ONE script that chains, loops, and filters tool calls in a sandbox.

Only the answer enters context.

The model decides what program to write. The program does the glue.

## Tweet 3
[chart image]

Same task, measured: 1,924 chars of tool payload in → 178 chars out.

90.8% kept out of context. And 427 tool schemas → 0 in the prompt.

## Tweet 4
The system that makes it pay off:

- a rubric: >10 items = script, direct calls for judgment/destructive steps
- 10 tested recipes (the model copies patterns it has seen)
- saved scripts as first-class tools: one call with params, zero authoring tokens on repeat work
- a per-script ledger: every script logs what it kept out

## Tweet 5
The honest math:

"99% savings" posts are modeled per-step numbers — one team rewrote their own post to say so.

Per bulk step: 85–91%, real and measured.

End-to-end: ~50% banked.

Both are good. Confusing them is how you get disappointed.

## Tweet 6
Security, because nobody posts it:

the sandbox has no network and no file system — but scripts wield the session's tools.

Credential files were one read away. So we built a guard that blocks them.

Know what your sandbox does NOT protect.

## Tweet 7 (REPLY to tweet 1 — links live here)
Kit, 4 files, MIT:

https://github.com/Mnstanchev/pi-codemode-kit

install.sh copies everything; doctor verifies in one command.

Works with any MCP server.

## Tweet 8 (reply to own reply, next day — bumps the thread)
One week of ledger data later:

[insert: real doctor daily-series numbers]

The inflection is visible in the cost trajectory, not in a claim.

---

## Pre-launch (1–2 weeks before): reply-first on niche accounts
Reply with substance on threads from: context-mode (34k★), bifrost, octocode,
sqz, codesight, destructive_command_guard maintainers/users + harness builders.
Rule: answer their question first; mention the kit only if it genuinely helps.
Zero-follower accounts grow on reply quality, not broadcast.

## Launch day sequence (same 48h window — star velocity triggers GitHub Trending)
1. Fix GitHub billing lock (Actions must be green)
2. X thread (above) + pin
3. Show HN: "Show HN: pi-codemode-kit – agents write one script instead of calling tools one by one" — lead with honest-math
4. Reddit: r/LocalLLaMA + r/mcp (sub reddiquette: numbers first, repo link in post body OK there)
5. Submit awesome-list PRs (drafts in awesome-pr-drafts.md)
6. Reply to every comment for 48h — velocity on replies is itself a ranking signal
