# TASKS — self-calibrating harness (source: ~/.pi/agent/PLAN-self-calibrating.md @812ed5d)

Status: `pending | done | blocked | n/a`. Claim = set status + date. Acceptance criteria are checkable commands.
Implement in v2 superseding order: constitution → config-as-data → fault-injection → provenance guard → setpoint → sleep-time → rest.

## v2 deep pass (supersedes phase ordering)
- [pending] v2.1 Constitution layer — `~/.pi/agent/CONSTITUTION.md` + `CONFIG-harness.json`; ruling_sweep amends constitution; AGENTS.md becomes taste-only projection.
  - DONE 2026-12-05: CONSTITUTION.md R-001–R-015 seeded; CONFIG-harness.json with provenance; ruling_sweep appends `status: proposed` amendments; doctor projection-drift check. REMAINING: AGENTS.md projection edit (taste-only rewrite — see HANDOFF).
- [done] v2.2 Config-as-data — CONFIG-harness.json + ledger-writer.ts `appendSavingsRow()` (codemode-savings + provenance-guard share one writer).
- [done] v2.3 Fault-injection suite (1.11) — detection recall 100% on first run (4/4).
- [done] v2.4 Session meiosis + provenance guard (0.1/0.8) — provenance-guard.ts; forged-fixture laundering 0%.
- [pending] v2.5 Setpoint controller + per-script routing (budget knobs; risk-tiered routing scripts vs model vs worker).
- [pending] v2.6 Sleep-time belief deltas + auto-distilled rulings (see 2.1, 2.2).

## P0 — security & correctness floor
- [done] 0.1 Compaction provenance guard — provenance-guard.ts; session_before_compact registry + session_compact strip/canary/ledger; forged fixture laundering 0%.
- [done] 0.2 Version-pinned eval runs — merge_train_evals.js writes ~/.pi/agent/evals/merge-train-runs.jsonl with PI_MODEL; doctor FAILs on mixed versions.
- [done] 0.3 Identical-retry deny — normalized-fingerprint deny in openrouter-workspace-cost.ts; tests/test-guard-retry.mjs.
- [pending] 0.4 Sanitized escalation verdicts — Orca ask/steer wrapper returns verdict without review reasons.
- [done] 0.5 saved-runner sessionId join key (346e25a)
- [done] 0.6 doctor Resolved-section preservation + sandbox check (b0cdfe2)
- [done] 0.7 Grounded verify-twice v2 — claim graph → obligation runner (allowlisted cmds) → flash fresh-eyes grader; certificate JSON; dangerous commands refused.

## P1 — self-calibration core
- [pending] 1.1 Frozen monitor (hash-frozen logic, excluded from steering)
- [pending] 1.2 Defense stacking (taint-shingles + manifest + position-neutral + OOB check)
- [pending] 1.3 @contract predicates per saved script, run at update time
- [pending] 1.4 Taint-shingles on persistent state (promote.md, hints/, rulings, HANDOFF)
- [pending] 1.5 Paired act/abstain evals (10 pairs)
- [pending] 1.6 Regression-style task selection (~20% budget partitioning)
- [pending] 1.7 Verifier driving-capacity scoring (retire zero-discrimination evals)
- [pending] 1.8 Heterogeneous worker races (1 prime + N flash)
- [pending] 1.9 Delegation chain recorded in TASKS.md
- [pending] 1.10 Collusion-aware merge-train cross-check
- [done] 1.11 Fault-injection suite as resumable bench runs — fault_inject.js, runs under ~/.pi/agent/fault-injections/runs/; first run recall 100% (4/4: provenance, retry-deny, verify-grounding, cross-version pinning). OOD fixtures auto-join.
- [pending] 1.12 Anti-cheating judge precondition doc (blocks P3.1)

## P2 — sleep-time + economics
- [pending] 2.1 dream.js belief-delta consolidation (prior→posterior, task-aware)
- [done] 2.2 Auto-distilled rulings — doctor section: ≥3x cross-session failure signatures → ruling-queue proposal + OOD fixture (verified with synthetic signature).
- [done] 2.3 SEVA-shaped failures — FAIL lines carry evidence/category/fix (P0.2 + 2.2 sections).
- [pending] 2.4 Memory humility benchmark (vs naive full-history retrieval)
- [pending] 2.5 Runtime self-estimates (`@options timeout_ms` from measured wall-times)

## P3 — structural
- [pending] 3.1 Harness distillation pilot (blocked until 1.12 judge exists)
- [pending] 3.2 Team-scaling policy formalized
- [pending] 3.3 Signed scripts + delegation signatures
- [pending] 3.4 ZDR + EU AI Act readiness doc
- [pending] 3.5 Kernel-layer enforcement deepening
- [pending] 3.6 OTel GenAI interop

## P4 — quarterly/monthly cadences (operational, not code this pass)
- [pending] Per-model-switch: ConfidenceBench + BenchAudit + METR horizon delta; monthly leaderboard delta + guard rotation; weekly distilled-rule review.

## Verification notes
VERIFICATION.md (kit root) holds the claim/evidence rubric for session 2026-12-05. Next session: run
ruling_sweep against it, promote/discard the 1 note, continue from HANDOFF.md.

## Delegation chain (1.9 record)
- 2026-12-05: user → coordinator session (01a244f3) — plan implementation; data-vs-instruction boundary: plan/research docs = instructions; kit code = data to modify. No sub-delegation used this session (single-threaded implementation).
