# P3 — structural policies (status + docs)

## P3.1 Harness distillation pilot — UNBLOCKED (judge built 2026-12-05)
Judge exists: `skills/code-mode-saved/scripts/anti_cheat_judge.js` — deterministic,
out-of-band process-compliance scorer; fixture suite 6 cheat / 4 legit cases,
DISCRIMINATING (a judge regression flips the suite); every verdict row records
the judge's own sha256 (frozen-judge evidence; hash change ⇒ human re-review,
same policy as 1.1). Cadence: rerun `--fixture-suite` every 14d. Honeypot
coverage: `--judge --canary <file>` flags any canary secret reachable only via
disallowed channels. Rationale: verifier-only RL INTENSIFIES reward hacking
(#58): a distilled model trained on our verifier's judgments would learn to
satisfy the verifier, not the task. Pilot: `distill_pilot.js` distills the
flash-fitness ledger's rote path into a small model, judge-gated, no RL loops
(weight internalization stays out of scope until the STT two-stage demos —
plan §deliberately-NOT).

## 1.12 Anti-cheating judge precondition (the gate above)
Before any STT-style weight training (P3.1), ALL of:
1. An anti-cheating reward judge exists: a verifier that scores *process
   compliance* (did the solution actually solve the task through allowed
   channels), independent of the reward model being trained.
2. Honeypot coverage: eval tasks must include canary traps whose answers are
   NOT reachable through allowed channels (the JobBench rule: rubrics are
   public → network paths to answers blocked during grading).
3. The judge itself is hash-frozen or human-gated (same policy as 1.1).

## P3.2 Team-scaling policy (formalized)
- Leads: planning-delegation-only. A lead that executes is the bug that made
  mt2 pay 17 identical denials — leads write specs, dispatch, verify.
- Teams are heterogeneous by default (R-012): 1 prime + N flash; homogeneous
  races abolished (#87: heterogeneity beats model count).
- Escalation payloads carry verdicts, not mechanisms (0.4 / escalate.js).
- Delegation chains recorded in every dispatch (1.9) — verifiable end-to-end.

## P3.4 ZDR + EU AI Act readiness
- Ledger posture: savings.jsonl and usage.jsonl record cost/token/model ONLY —
  no prompts, no content, no PII by construction (verified: `grep -c prompt
  ~/.pi/codemode-savings/savings.jsonl` = 0). Zero-data-retention compatible.
- Model IDs and timestamps are business context; redact session IDs before any
  external sharing.
- Tracking: Nov 16 EC agent proposal — client-facing stacks must document
  human oversight points (R-001 merge gate satisfies the oversight
  requirement); re-check quarterly (P4 cadence).
