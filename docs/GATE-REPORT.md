# Taste-skill gate report — docs/site/index.html (Nov 2026 build)

Build: dealt (never hand-picked) — hero triptych · palette stone-blueprint · type chivo+chivo-mono · radius sharp · nav-mega · footer-dark · close-type · moments letters-assemble/iris-opens.

## Open FAILs (45) — the honest list
The gate ran its 3 rounds; these remain open and are the next work session's queue:

- **Sparse / empty-area / section-air** on #run, #diagram, #numbers, #compare, #install, #get — every section under-fills its 900px screen. Fix: real content height per section (more UI fragments, fuller proof panels), not padding.
- **no-visual** on #diagram and #compare — the hub diagram does not mount (diagrams/mount.js + data-diagram JSON needs debugging; icons fetched, render absent) and #compare is a bare table.
- **moment-none** — letters-assemble is preloaded but not attached to a statement section; iris-opens has no section.
- **cut-text** ×3 — terminal lines overflow at narrow widths (long clone command, long doctor line).
- **section-gaps / section-height (footer)** — vertical rhythm between sections; footer markup should come from the starter's footer-closing template.
- **contrast** ×2 — `.t-small.muted` panels under 4.5:1 on stone.
- **copy-headings** on "The ledger beside the run".

## Waivers (2)
- hero-lines: h1 final, category+buyer naming required by copy rules.
- menu-toggle: starter-verbatim button; system.js drives the state, the headless harness doesn't.

## What IS verified
DOM balance clean (parser-checked) · dealt palette/type/hero · real fragments (window, terminal-run) rewritten to the product · copy-lint run (fillers removed) · icons scanned and fetched · sanitize clean · JS/TS shipped files syntax-checked · install path smoke-tested in CI.
