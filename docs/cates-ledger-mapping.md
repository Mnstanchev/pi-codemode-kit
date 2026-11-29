# CATES TOKEN-ECONOMICS ledger mapping (2026-11-29, item 26)

Maps our ledgers to Microsoft's CATES end-to-end economics schema
(`schemaVersion: 1`, docs/TOKEN-ECONOMICS.md). Goal: our measurement becomes
standard-shaped, and claims inherit CATES's honesty rules ("unknown is never
zero", "do not collapse into one score").

## Field mapping

| CATES record | Ours today | Gap / action |
|---|---|---|
| request record: model, tokens in/out, charges | `usage.jsonl` rows (costUsd, tokens, provider, model, timestamp) | complete |
| cache read/write subsets + applicable rates | `tokens.cacheRead/cacheWrite` | complete |
| request status / retry purpose | not recorded | add `status` (ok/aborted/error) + `purpose` (work/verification/steer-response) on append |
| exclusive child requests (workers) | sessionId per worktree cwd | complete (session-scoped) |
| compaction events | not recorded | record when pi compaction notification observed |
| task outcomes | not recorded | `outcomes.json` (accepted/abandoned/retried) joined by `bin/cost-per-task.js` |
| cost per accepted task | computed in `bin/cost-per-task.js` | unknown stays `null` when attempts uncounted — CATES semantics |
| guard/loop interventions | `guardFired`, `ladderFired`, `costAtFire`, `primeCostAtFire`, `unverifiedClaim`, `churnSteered` | our extension beyond the standard |
| rate provenance | price at call time implied by costUsd | document price table per model snapshot |
| latency p50/p95 | not recorded | optional: durationMs already in pi messages |

## Honesty rules adopted verbatim

1. Unknown is never replaced by zero cost or zero improvement.
2. Cost comparisons only when task-suite, client, model, environment, currency labels match.
3. Static configuration scores never stand in for runtime evidence (`docs/runtime-evidence.json`).
4. Never one composite "savings score" — cost, cache, acceptance, config hygiene stay separate numbers.

## Converter

`bin/cates-economics.js` emits CATES-shaped request records from
`usage.jsonl` (schemaVersion: 1, status/purpose defaults filled conservatively
as "unclassified" rather than guessed).
