# Launch kit — November 2026 platform mechanics, applied

Everything below is grounded in what's verifiable right now: X's open-source
recommendation algorithm repo, GitHub's search documentation, Google's
structured-data deprecations, and YouTube search-suggest data.

## X (algorithm repo is public — the signals are known)

Ranked by: reply/engagement probability weighted by author relationship, dwell
time, native media, profile-visit probability. **External links in the post
body suppress reach** — links go in the first reply. Negative feedback
(blocks/mutes) suppresses hard. For a zero-follower account, the documented
growth mechanic is **reply-first**: thoughtful replies on big accounts in the
niche (agents/MCP/harness builders) for 1–2 weeks before the launch post.

**Launch post (pin it):** use the hero chart image + hook
"Your agent re-reads every tool result it has ever received. This stops that."
+ the honest-math line (~50% banked, not 99%). Link to GitHub in reply 1.
Best hours for dev audience: Tue–Thu 9–11am US East.

**Reply targets:** maintainers/users of: context-mode, bifrost, octocode,
destructive_command_guard, modern-web-guidance, sqz, codesight — same pain,
adjacent solutions; their threads have your exact audience. Add value, don't
shill; mention the kit only where it genuinely answers someone's problem.

**Hashtags:** none in body (2026 X treats them as spam signals); the words
"Code Mode", "MCP", "context engineering" carry the search.

## Google

- FAQ rich results are deprecated for most sites — do NOT expect stars from
  FAQPage schema. What still works: **WebApplication + SoftwareSourceCode**
  JSON-LD (shipped in `docs/site/index.html`), clean title/description, and
  **being quotable by AI Overviews** — short definitional sentences ("Code Mode
  is a pattern where…") are what AI Overviews lift.
- The GitHub Pages landing site (`docs/site/`) gives Google a canonical,
  meta-tagged, schema-bearing URL independent of github.com.
- Backlinks are the authority lever: awesome-list PRs (drafts below) + any
  blog post that links the repo.

## GitHub

Search ranks: keyword match (name/description/topics/README) + stars + recency
+ activity. Trending needs **star velocity** (stars/day, not totals) + topic
diversity. Already shipped: 16 topics, keyword-mapped description/README,
CI, v1.0.0 release, discussions.

Still needed (user actions):
1. **Fix the GitHub billing lock** — Actions are disabled account-wide until
   then; the green CI badge is part of the trust signal.
2. **Social preview image** — Settings → General → Social preview (upload
   `assets/context.svg` converted to PNG 1280×640; API can't do this).
3. **Pin the repo** on your profile (UI-only).
4. Star velocity: launch everything in the same 48h window (X post + HN
   Show HN + Reddit r/LocalLLaMA + r/mcp) — velocity is what triggers
   Trending, and Trending is what triggers the second wave of organic stars.

## YouTube

Search demand verified via YouTube suggest: "code mode mcp", "code mode vs
mcp". Nobody has uploaded a **measured** Code Mode teardown — the gap is real.

**Video to make (8–12 min):** "I measured Code Mode on my own agent stack —
not 99%." Structure: hook (the 1,924→178 chart) → old way (tool-call dance,
cost math) → live demo (fleet sweep in one script) → the honest numbers →
guard/security → install. Title options:
- "I Measured Code Mode on My Own Agent Stack (Not 99%)"
- "MCP's Context Window Problem — Solved and Measured"
Description: first 2 lines = the hook + repo link; tags: code mode, codemode,
mcp, context window, programmatic tool calling, pi agent, token savings,
ai agents. Also cut a 45s Short of just the fleet-sweep demo.

## Backlinks (prepare, then submit manually)

Ready-to-paste entries for the big lists (submit yourself — third-party PRs
should come from you):
- awesome-mcp-servers: "pi-codemode-kit — Code Mode/programmatic tool calling
  system for the pi coding agent: rules, recipes, saved-script runner,
  per-script savings ledger, credential guard."
- awesome-ai-agents / awesome-context-engineering: same entry, framing shifted
  to "context engineering tooling".
- Hacker News: Show HN post, Tue–Thu morning US East; title: "Show HN:
  pi-codemode-kit – agents write one script instead of calling tools one by
  one". Lead the text with the honest-math framing — HN rewards the admission.
