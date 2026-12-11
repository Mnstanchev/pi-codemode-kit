# TASKS — self-calibrating harness (source: ~/.pi/agent/PLAN-self-calibrating.md @812ed5d)

Status: `pending | done | blocked | n/a`. Claim = set status + date. Acceptance criteria are checkable commands.
Implement in v2 superseding order: constitution → config-as-data → fault-injection → provenance guard → setpoint → sleep-time → rest.

## v2 deep pass (supersedes phase ordering)
- [done] v2.1 Constitution layer — CONSTITUTION.md R-001–R-015 + CONFIG-harness.json + ruling_sweep amendments + doctor projection check + AGENTS.md projection edit (doctor: "OK no code-enforced rules duplicated as prose").
  - DONE 2026-12-05: CONSTITUTION.md R-001–R-015 seeded; CONFIG-harness.json with provenance; ruling_sweep appends `status: proposed` amendments; doctor projection-drift check. REMAINING: AGENTS.md projection edit (taste-only rewrite — see HANDOFF).
- [done] v2.2 Config-as-data — CONFIG-harness.json + ledger-writer.ts `appendSavingsRow()` (codemode-savings + provenance-guard share one writer).
- [done] v2.3 Fault-injection suite (1.11) — detection recall 100% on first run (4/4).
- [done] v2.4 Session meiosis + provenance guard (0.1/0.8) — provenance-guard.ts; forged-fixture laundering 0%.
- [done] v2.5 Setpoint controller — setpoint.js routes ops by RISK tier from CONFIG setpoint.routes (user-gate/script/flash); live-verified; timeout tuning via timeout_suggest.
- [done] v2.6 Sleep-time — dream.js belief deltas (2.1) + auto-distilled rulings (2.2) + fatigue-budgeted review hook in cadence.js.

## P0 — security & correctness floor
- [done] 0.1 Compaction provenance guard — provenance-guard.ts; session_before_compact registry + session_compact strip/canary/ledger; forged fixture laundering 0%.
- [done] 0.2 Version-pinned eval runs — merge_train_evals.js writes ~/.pi/agent/evals/merge-train-runs.jsonl with PI_MODEL; doctor FAILs on mixed versions.
- [done] 0.3 Identical-retry deny — normalized-fingerprint deny in openrouter-workspace-cost.ts; tests/test-guard-retry.mjs.
- [done] 0.4 Sanitized escalation verdicts — escalate.js wrapper (verdict+scope only, mechanism redacted); unit-tested.
  - WIRING 2026-12-05: escalate rule added to agent-discipline.md (5b) + harness worker spec template + templates/worker-spec-template.md — specs now route review-reason escalations through the wrapper, not plain ask.
- [done] 0.5 saved-runner sessionId join key (346e25a)
- [done] 0.6 doctor Resolved-section preservation + sandbox check (b0cdfe2)
- [done] 0.7 Grounded verify-twice v2 — claim graph → obligation runner (allowlisted cmds) → flash fresh-eyes grader; certificate JSON; dangerous commands refused.

## P1 — self-calibration core
- [done] 1.1 Frozen monitor — freeze_monitor.js manifest + doctor drift gate (hash b1affecb7b9fe6ec); agents cannot rotate it (R-001).
- [done] 1.2 Defense stacking — doctor gate verifies all 5 layers present in deployed code.
- [done] 1.3 @contract predicates — bin/contract-check.js + contracts/ dir; run before commit; contracts never compose; negative path exits 1.
- [done] 1.4 Taint-shingles on persistent state — doctor audit with saved-runner's injection signatures over hints/promote/ruling-queue/CONSTITUTION/HANDOFF.
- [done] 1.5 Paired act/abstain evals — 10 pairs, headless flash run (abstain-evals.sh sequential — concurrent pi runs cross-contaminate); success 4/5, abstention 4/5 ≥60%; version-pinned record.
- [done] 1.6 Regression-style task selection — eval_select.js: ~20% budget, discrimination-ordered.
- [done] 1.7 Driving-capacity scoring — zero-discrimination evals retired in eval_select.js. DONE pass 3: 3 negative-case injections (FI-N1..N3) added — suite 7/7, detector evals now discriminate.
- [done] 1.8 Heterogeneous races — templates/worker-spec-template.md + CONFIG dispatch.heterogeneous (R-012); homogeneous abolished.
  - WIRING 2026-12-05: code-mode-doctor race-composition check over `orca worktree ps --json` (counts workers/repo, all-homogeneous → FAIL, no model hints → WARN, SEVA-shaped); R-012 line in agent-discipline.md Coordinator rules.
- [done] 1.9 Delegation chain — mandatory DELEGATION CHAIN block in worker spec template + record in TASKS.md.
  - WIRING 2026-12-05: DELEGATION CHAIN block (user → coordinator → worker, task/dispatch ids) added to the harness skill's worker spec template (it had only the repo template's copy).
- [done] 1.10 Collusion cross-check — merge_train_proposal.js FLAGS shared unusual phrasing across worker reports; independent reports pass; unit-tested.
- [done] 1.11 Fault-injection suite as resumable bench runs — fault_inject.js, runs under ~/.pi/agent/fault-injections/runs/; first run recall 100% (4/4: provenance, retry-deny, verify-grounding, cross-version pinning). OOD fixtures auto-join.
- [done] 1.12 Anti-cheating judge precondition — docs/policies-p3.md (judge + honeypots + frozen judge).

## P2 — sleep-time + economics
- [done] 2.1 dream.js v2 — persistent prior (dreams/state.json); writes ↑/↓/Δ belief deltas only; task-aware filter (--task); baseline→delta verified live.
- [done] 2.2 Auto-distilled rulings — doctor section: ≥3x cross-session failure signatures → ruling-queue proposal + OOD fixture (verified with synthetic signature).
- [done] 2.3 SEVA-shaped failures — FAIL lines carry evidence/category/fix (P0.2 + 2.2 sections).
- [done] 2.4 Memory humility — memory_humility.js paired benchmark + doctor gate. PASS 3 FIX: retrieval now 100% = naive 100% (deterministic state seeding in session-start + fair full-pipeline benchmark). Doctor gate OK.
- [done] 2.5 Runtime self-estimates — codemode-savings records wallMs; timeout_suggest.js emits p90×1.25 → @options suggestions.

## P3 — structural
- [blocked] 3.1 Harness distillation pilot — blocked by 1.12 per plan (docs/policies-p3.md).
- [done] 3.2 Team-scaling policy — docs/policies-p3.md.
- [done] 3.3 Signed scripts — bin/sign-scripts.sh sha256 manifest; verify FAILs on drift (tamper-tested).
- [done] 3.4 ZDR + EU AI Act — docs/policies-p3.md (no-PII posture verified by grep).
- [done] 3.5 Out-of-band runner enforcement — saved-runner denies >120s scripts without HELD_TURN_ALLOW regardless of in-band guards; unit-tested.
- [done] 3.6 OTel GenAI — otel_export.js emits gen_ai.* spans JSONL; live export verified.

## P5 — discovery grounding (R-018, 2026-12-09)
- [done] 5.1 Grounding guard — extensions/grounding-guard.ts + lib/grounding.mjs: graph-first gate (grep/find/cat/read of code blocked until one graph call) + end-of-turn citation check (file path and :line must exist; honest "does not exist" sentences exempt). Values in CONFIG-harness.json `grounding`. tests/test-grounding.mjs.
- [done] 5.2 Discovery gate fixes — tool-call field is `input` not `args` (script-name check never fired; gate opened only via nested ctx calls); failed session-start now REVOKES the gate; session-start throws when all discovery sources fail, reports `degraded`, `graph_project_suggested`, `discovery_contract`.
- [done] 5.3 bin/discovery-eval.js — filesystem-graded discovery eval (6 real + 4 fake), rows in evals/discovery-runs.jsonl.

## P4 — quarterly/monthly cadences (operational, not code this pass)
- [done] P4 cadences — cadence.js checker (mark/record + due list); all 6 cadences tracked, state in ~/.pi/agent/cadence/.

## Verification notes
VERIFICATION.md (kit root) holds the claim/evidence rubric for session 2026-12-05. Next session: run
ruling_sweep against it, promote/discard the 1 note, continue from HANDOFF.md.

## Delegation chain (1.9 record)
- 2026-12-05: user → coordinator session (01a244f3) — plan implementation; data-vs-instruction boundary: plan/research docs = instructions; kit code = data to modify. No sub-delegation used this session (single-threaded implementation).
