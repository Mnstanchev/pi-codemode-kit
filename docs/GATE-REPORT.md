# Gate report — Inkling redesign (Nov 2026)

The Inkling-style page (docs/site/index.html) is a NEW build; its first gate pass opened 82 FAILs
(spacing/flush/no-visual family — sections need content density and the checker wants framed visuals
in hero/family/work sections). Previous tasteskill build closed 45→23 before being replaced.

Queue for the next design session: run 3 gate rounds on the Inkling page, adding framed visuals
(the context.svg/savings.svg charts as framed tiles in hero/family), fixing flush paddings
(statline cells, term bar, steps), fold-cut on #family h2, off-viewport tables.
5 waivers remain valid (hero-lines, menu-toggle, scroll-reveal, off-viewport tbl, copy-headings run-h).

Meantime the page is detector-clean (impeccable: 0 anti-patterns, 3 advisories) and visually
verified at 1440/390 via agent-browser.
