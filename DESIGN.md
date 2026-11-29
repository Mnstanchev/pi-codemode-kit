# DESIGN.md — OrcaDash

<!-- impeccable:design-schema 1 -->
Recorded from the built world (The Agent Cashbook, seed:1dbc7ed88806e6f0). Native AppKit, single file `menu-bar/orca-dash.swift`. Operate mode.

## Identity

Agent spend read as a bookkeeper's cashbook: every row is a posting, every money line answers "and then how much in total?". The dark HUD shell carries it; the world lends type, palette, density, and one signature move — never layout or controls. Navigation is native (popover, segmented tabs, status-item menu).

## Palette & material

- Shell: `NSVisualEffectView` `.hudWindow` behind-window vibrancy (popover + dashboard both).
- Money/figures: `monospacedDigitSystemFont` everywhere; `money()` = 22pt bold, table values 12.5–13pt.
- Semantics, strictly: **green = savings only**; **amber = burn**; **red = anomaly** (cost > $1 or > 300 reqs); **accent (controlAccentColor) = live/selection/cached tokens**; everything else neutral `labelColor`/`secondaryLabelColor`.
- Intensity ramp (donor: darkroom exposure record): posting rows tinted by cost share — `labelColor` at alpha `0.07 × min(cost/topCost × 2, 1)`, radius 5. Continuous tone, never binary flags.
- Hairline seams (donor: dark-first console): `NSBox` separators and 0.25-alpha `.separatorColor` table grid lines; horizontal grid only. Shadows nowhere.

## Type & composition

- Tracked small-caps section headers, 9.5–10.5pt semibold, `secondaryLabelColor`.
- Hero strips: quiet stat columns (value 22pt bold over 9.5pt label), fillEqually, hairline separators between; green reserved for SAVED — CACHE.
- Copy: short, honest ("burn $x/h", "idle", "since open"); no emoji in UI copy — icons are Lucide stroke paths (zap, flame, folder, cpu, power, refresh, dashboard, chevrons).

## Signature move

The running balance: History table carries a cumulative **Running total** column (semibold mono, chronological postings); the popover carries the running delta ("▲ $x since open · yesterday $y") in a fixed burn row. DayBarsView: one accent bar per day, day-of-month labels, today's bar full accent, others 0.28 alpha.

## Controls & states

Native controls only (NSSegmentedControl, NSButton, NSTableView .inset, NSPopover). Destructive action (quit) isolated by a fixed 10pt gap in the footer (donor: destructive isolation). Realtime state: FSEvents debounce 0.4s → recompute → re-render; refreshes never block the main thread (background fetch + onChange). Scroll restores to top after every re-render (deferred past layout; document view is flipped — top = origin 0).

## Rules for future edits

1. Any view that `reload()` updates must be the same object the user sees (no orphan copies in factories — the v9 dashboard bug).
2. Hiding a tab hides the enclosing scroll view, not the bare table; the shared table serves Projects AND Models — hide only for History.
3. `loadView` must not write data values; end it with `reload(stats)`.
4. Never fetch (OpenRouter prices, credits) on the main thread.
5. Truncation check: hero columns hold "↑8.2M ⚡415M ↓1.4M" at their font sizes — `tokF` drops decimals ≥100M for this.
