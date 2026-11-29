# DESIGN.md — OrcaDash

<!-- impeccable:design-schema 1 -->
Recorded from the built world: **The Departure Board** (user-pinned direction 8, raised by console + Crouwel donors). Native AppKit, single file `menu-bar/orca-dash.swift`. Operate mode.

## Identity

Agent runs as departures on a split-flap board: projects are carriers, worktrees are flights, workers are boarding/arrived/cancelled states. The board is matte black with amber figures — no vibrancy, no shadows, no decoration.

## Palette & material

- Shell: opaque matte near-black `#090b0c` window (FIDS, not vibrancy); popover keeps hudWindow blur with a black LCD inset panel.
- **Amber `#ffb000` = money** (hero total, cost columns, board headers, LED bars); **green = savings/boarding** only; **red = cancellations/anomaly**; everything else neutral grays. Blue is retired except the cached-token data column.
- Tracked small-caps everywhere for headers (`tracked()` = kern 0.12×size); tabular mono figures for all quantities.

## Layout (the changed structure)

- Dashboard: board header band (ORCADASH ✦ DEPARTURES + live CLOCK) → inline ticker band (Today · Saved · Kept out · Tokens as label-value pairs) → native tab bar (Departures / Fleet rates / Arrivals) → day bars on a baseline rule → FIDS table → status footer with legend.
- FIDS table columns: Carrier/Flight · **State** (● BOARDING green / ✓ ARRIVED gray / ✗ CANCELLED red, from real Orca worker states) · Cost (amber) · Reqs · token split.
- Popover: header row (back · title · CLOCK) → black LCD panel with dot-leader rows (Today / Saved—cache / Tokens) + kept-out chip + counterfactual inside the panel → burn row → hourly LED bars → postings list with inline state chips → footer, quit isolated by a fixed gap.

## Rules for future edits

1. State chips come from `stateTag()` — one source of truth for ● BOARDING / ✓ ARRIVED / ✗ CANCELLED (worker states: ready/succeeded/failed).
2. Money is amber via `money()` and explicit `boardAmber`; never color savings anything but green.
3. Any tracked label must be `NSTextField(labelWithString:)` — plain `NSTextField()` is an editable field and shows a focus ring.
4. Day bars draw in a flipped view: labels top (y=2), bars anchored to the baseline rule at the bottom edge.
5. Data rules unchanged: no network on the main thread; `loadView` ends with `reload(stats)`; re-renders scroll to top; hiding a tab hides enclosing scroll views; the shared table serves Departures AND Fleet rates.
