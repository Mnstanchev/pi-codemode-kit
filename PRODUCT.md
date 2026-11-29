# Product

<!-- impeccable:product-schema 1 -->

## Platform

native macOS (AppKit, Swift, single-file app `menu-bar/orca-dash.swift`; no web surface)

## Stack

Swift + AppKit, compiled with `swiftc` by `menu-bar/build.sh` into `~/Applications/OrcaDash.app`. No external dependencies. (Delegated by the existing codebase — recorded, not chosen this session.)

## Users

Primary user: Mnstanchev — a solo developer running multiple AI coding agents (pi + OpenRouter models, Orca-managed worktrees) across many projects all day, every day. He glances at the menu bar between tasks; opens the dashboard a few times daily; never reads documentation.

## Product Purpose

OrcaDash shows, in real time (FSEvents on the usage ledgers), what his agents cost today, what prompt-cache discipline saved him against real OpenRouter prices, and which project/worktree/model is burning money — so he can intervene while it is happening, not in a monthly bill. Success = "I open it, I know in two seconds if something is wrong."

## Positioning

Spend + savings in one glance at the menu bar, computed from HIS ledgers at HIS models' real prices (OpenRouter `input_cache_read`), with counterfactual pricing ("same tokens on a premium model"). A billing dashboard could copy the spend; it could not copy the cache-discipline savings framing or the Orca worker feed.

## Facts

- Data sources (must be preserved): `~/.pi/openrouter-workspace-cost/usage.jsonl` (per-request ledger: timestamp, cwd, model, costUsd, token split), `~/.pi/codemode-savings/savings.jsonl`, OpenRouter `/api/v1/models` (prices) and `/api/v1/credits` (lifetime usage + balance), `orca orchestration worker-list --json`.
- Surfaces: menu-bar status item (⚡ Lucide zap, right-click menu), popover (primary), dashboard window (projects/models/history tabs), drill-down detail views.
- Constraints: dark-mode HUD aesthetic committed in code (hudWindow vibrancy, Lucide stroke icons, monospaced-digit money, green reserved for savings); single-file Swift; no network on the main thread; 0 compiler warnings.
- Open decisions: none recorded.
