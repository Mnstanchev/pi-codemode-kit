# PLAN (FULL) — Token Economics Without Productivity Loss

**2026-12-07 · owner: coordinator sessions · repo: pi-codemode-kit · status: v2 — full plan, nothing deferred**
**Baselines: $823.85 all-time · $35.06 last 7d · 9,483 req/7d · 98% flash · cache-hit 99.9%**
**Every number below comes from `~/.pi/openrouter-workspace-cost/usage.jsonl` or the 2026-12-06/07 weekly audit run (auto-weekly-ledger-audit-run-2).**

---

## 0. Baseline facts (the evidence base)

| # | Fact | Number | Source |
|---|---|---|---|
| F1 | Sessions >150 requests hold | 361 sessions = **67% of spend** ($549/$824) | ledger, all-time |
| F2 | Spend after the last guard fire (churn) | **$45.15 total, median $0.79/session, 4/38 stopped promptly** | ledger `guardFired`+`costAtFire` |
| F3 | Worst post-fire churn | $4.92, $4.17, $3.41, $3.41, $2.71 (sessions 01a22644, 01a226d3, 01a24c2f, 01a24ca1, 01a22684) | ledger |
| F4 | Ladder-fired sessions | 58 sessions, 985 fires, **$41.29 = 5% of spend** | ledger `ladderFired` |
| F5 | Effective cost/request | **median $0.0039** (flash marathons) | ledger |
| F6 | Model mix | 98% flash, 0 prime-tier sessions >$0.50 | weekly audit |
| F7 | 7d spend curve | ~$2.7–3.9/day (12-01→04), $9.51 (12-05), $11.48 (12-06) | weekly audit |
| F8 | Context windows in use | status bars show 22–35% **of 1.0M tokens** — auto-compaction never triggers | Orca titlebar |
| F9 | Steering delivery | was silently broken (983 fires recorded, 0 delivered) — fixed 12-06/07, regression-tested | decision store vs transcripts |

**Root cause of the waste (research + data agree):** with cache-reads at ~0.1×, cost per request
grows ~linearly with session context length. The 1M window (F8) means nothing ever forces context
down, so marathons accumulate 400–800k tokens and every request re-bills them. The lever is
**deliberate context checkpoints** — compaction or handoff — long before the window is full.

**The economic identity:** `spend ≈ Σ(context_len(i) × effective_rate(i))`. Only two levers:
1. fewer requests per unit of work → batching, graph-first, tier discipline;
2. smaller context per request → compaction, checkpoint+resume, subagent isolation.
Measured sanity: at 400k context a flash request bills ~4× the F5 median; at 800k, ~8×.

---

## 1. Workstream A — Context-budget guard (the missing lever)

**Goal:** keep working context small enough that per-request cost stays near F5.
**File:** `extensions/openrouter-workspace-cost.ts` (+ `CONFIG-harness.json` keys).

| Step | Change | Detail |
|---|---|---|
| A1 | Compute context length per assistant message | `ctxLen = usage.input + usage.cacheRead` (tokens) in the existing `message_end` handler — no new event hook needed |
| A2 | SOFT budget — steer once | `ctxLen ≥ CFG.cost.contextBudgetSoft` (default 250,000 tokens ≈ 25% of window): steer kind `context-budget` — "context >250k; finish the current step, then /compact or checkpoint (HANDOFF.md). Continue the task." Toast once. Recorded in decision store. |
| A3 | HARD budget — checkpoint steer once | `ctxLen ≥ CFG.cost.contextBudgetHard` (default 400,000): steer the marathon-grade checkpoint text (§B1) once per session. No block — the model chooses compact vs handoff based on task shape. |
| A4 | Config | `CONFIG-harness.json → cost.contextBudgetSoft/Hard` (tokens). Defaults live in code if keys absent. |
| A5 | Tests | new `tests/test-context-budget.mjs`: fake usage crossing 250k fires soft exactly once; crossing 400k fires hard exactly once; below thresholds → nothing. Same fake-pi pattern as `tests/test-steer-delivery.mjs`. |
| A6 | Live check | one scratch pi session (unattended env) fed a large-context fake flow — assert steer lands as user message (R-003: real runtime path). |

**Why this is the biggest lever:** it acts on F1 (67% of spend) at the moment cost/request starts
climbing, instead of waiting for request-count/cost caps that a flash session reaches only after
~100 requests of accumulated context.

---

## 2. Workstream B — Checkpoint & auto-resume (replaces "stop")

**Goal:** a session that reaches a cap loses zero work — it *transfers* state and continues in a
fresh, cheap session. Productivity cost ≈ 1 minute of handoff writing; savings ≈ all remaining
requests at fresh-session prices.

| Step | Change | Detail |
|---|---|---|
| B1 | Reword `HANDOFF_INSTRUCTION` | from "…commit it, then send worker_done … and **stop**" to "…write HANDOFF.md (task state, done, next, verification evidence, open questions), commit, and END THE SESSION — a fresh session resumes from it via ctx_search." Only marathon + churn guards use this text (validated 12-07: ladder/repeat/sleep-poll coach, they never stop). |
| B2 | Auto-resume automation | new `pi-codemode-kit/bin/checkpoint-resume.sh`: detects a worktree whose last session ended with a checkpoint (HANDOFF.md commit + session end) and spawns `orca worktree`-scoped fresh agent with prompt "resume from HANDOFF.md — verify state, continue". Uses Orca `saved-resume-origin` capability (already listed in runtime capabilities). |
| B3 | Loop protection (mandatory) | (a) HANDOFF.md must carry `checkpoint-chain: N` — B2 only auto-resumes if N < 3 per worktree per day; (b) minimum 15 min between auto-resumes of the same worktree; (c) chain-cap exceeded → stop, leave a flag for the human in the audit report. Prevents respawn loops from burning the savings. |
| B4 | Compaction alternative | verify pi's built-in compaction threshold setting; if configurable, set sessions to auto-compact ≈25% of window. In-thread tasks (one coherent thread, no verification split) prefer compaction; task boundaries prefer handoff. If not configurable, A2/A3 steers are the mechanism. |
| B5 | Pilot | one worktree (kit sandbox, not live stankov) runs a full checkpoint→auto-resume cycle: session A fires marathon cap, writes HANDOFF, ends; B2 spawns session B which resumes and finishes. Acceptance: B completes with total spend < A continuing solo would have cost (projected from F5 curve), and HANDOFF chain links logged. |
| B6 | Tests | `tests/test-checkpoint-chain.mjs`: parse chain markers, enforce caps (a)+(b) — pure function tests, no runtime session needed. |

---

## 3. Workstream C — Fewer requests per unit of work (already largely landed)

| Step | Change | Detail |
|---|---|---|
| C1 | Coaching steers (done) | ladder/repeat/sleep-poll steer their own text and say "continue the task" (12-07 commit 9e5b8f4/238c28b). |
| C2 | Held-turn blocks (done) | bash/ctx_execute long-wait shapes blocked with HELD_TURN_ALLOW override — each hit saved 2–10 min of dead wall-clock. |
| C3 | Graph-first (keep, no new rule) | AGENTS.md already mandates graph tools; the ladder steer reinforces it. No cap change. |
| C4 | Recipes/saved scripts | `code-mode-recipes` + `code-mode-saved` already exist; add one-line pointer in the ladder steer text only if audit shows ladder sessions still >5% of spend after 2 weeks (expected not to). |
| C5 | Explicitly rejected | tighter RAW_CALL_LIMIT (6→4): F4 shows 5% of spend — noise > savings. Revisit trigger: ladder-fired share >10% for two consecutive audits. |

---

## 4. Workstream D — Tier discipline (keep, do not change)

- Flash default ($0.0039/req median), zero prime violations (F6) — the ladder (R-005) is working.
- Premium tiers keep the tighter premiumUnattended caps (60/$0.75, 120/$1.50) + primeWarnUsd.
- Flash marathon thresholds stay at 100/$1.5 · 200/$3.0 — generous on the cheap tier is correct;
  the context-budget guard (A) is the real limiter for flash marathons.
- **Do not lower flash thresholds now** (churn was a delivery bug — F9). Revisit trigger: §5-E2.

---

## 5. Workstream E — Measurement & auto-tuning (weekly audit extensions)

| Step | Change | Detail |
|---|---|---|
| E1 | Audit adds a KPI block | the automated weekly run (`auto-weekly-ledger-audit`) prints: (a) $/day + $/task where task = day-scoped commit in a managed worktree; (b) tasks/day trend; (c) median post-fire churn; (d) marathon spend share; (e) checkpoint-chain events count. |
| E2 | Threshold-tuning rule (data-gated) | if median post-fire churn is still >$0.50 for two consecutive audits AFTER steering delivery (i.e., sessions ignore delivered stop-orders), lower unattended thresholds one notch (100/$1.5 → 75/$1.0). Not before. |
| E3 | Spin audit | any session with >$0.50 churn after its last fire appears in the audit's top list with its last 3 tool calls (from decision-store hints) — so a human can see *why* the guard failed to stop it. |
| E4 | Targets | spend −40% in 2 weeks vs the $35.06/7d baseline (→ ~$21/7d) at constant or better tasks/day. Marathon share 67% → <40%. Post-fire churn median <$0.10. |

---

## 6. Rollout schedule (risk-sorted, with dates)

| When | Step | Risk | Rollback |
|---|---|---|---|
| **12-07 (done)** | HANDOFF wording fix shipped in earlier commits; steer delivery + ladder fix live (238c28b) | none | git revert |
| **12-08..09** | A: context-budget guard + tests (A1–A6) | low — steer-only | revert commit; config key absent = disabled |
| **12-10** | B1 wording (checkpoint replaces stop) + E1 audit KPI block | none (text + report) | revert |
| **12-11** | Weekly audit validates all of the above against real week data | — | — |
| **12-12..13** | B2/B3/B6: checkpoint-resume script + loop caps, pilot on kit sandbox (B5) | medium — new automation | kill script; chain caps bound it |
| **12-14..20** | Full monitoring week; E2 rule armed but dormant | — | — |
| **12-21+** | Tuning only if E2 trigger fires; consider extending A thresholds per-task-type | — | — |

Running sessions keep the code they loaded at start — every fix reaches new sessions only; a
running worker must be restarted (or manually steered, as done for 01a24c2f) to pick up fixes.

---

## 7. Explicitly protected (the productivity guarantee — no exceptions without a new ruling)

1. **No hard blocks** except held-turn shapes (proven time-wasters). Context guard is steer-only.
2. **Steer noise floor:** ≤6 delivered steers/hour/session, 10-min per-kind coalescing.
3. **Stop-orders** only from marathon caps + churn detector; all other guards coach and say "continue".
4. **Flash generosity:** unattended flash thresholds stay 100/$1.5 · 200/$3.0 — more work on the
   cheap tier is never punished.
5. **State is never lost:** every cap transition hands state forward (HANDOFF.md commit, chain-linked,
   auto-resumed). A checkpointed session's task continues — the *session* ends, not the *work*.

## 8. Rejected proposals — with revisit triggers (do not reopen without new data)

| Proposal | Verdict | Evidence | Revisit when |
|---|---|---|---|
| Tighter raw-call cap 6→4 | rejected | F4: 5% of spend | ladder share >10% two audits running |
| Lower unattended thresholds now | rejected | churn was a delivery bug (F9) | E2 trigger: churn >$0.50 median two audits running |
| Stop-order for ladder/repeat/sleep-poll guards | rejected (12-07) | fresh worker died after 6 raw calls | none — coach-only is the design |

## 9. File-level change list (complete)

| File | Change | Status |
|---|---|---|
| `extensions/steer.ts` | sticky bind, coalescing, hourly cap | **done** |
| `extensions/openrouter-workspace-cost.ts` | steer delivery wiring; ladder/repeat/sleep/verify/failed-streak coach-texts; bash held-turn block | **done** |
| `extensions/secret-guard.ts` | TDZ fix; `process\.env` lookbehind | **done** |
| `bin/reapply-patches.sh` + context-mode `pi/index.js` | held-turn false positive (explicit timeoutMs only) | **done** |
| `tests/test-steer-delivery.mjs` | steer delivery + held-turn + secret-guard + unattended-ladder regression tests | **done** |
| `extensions/openrouter-workspace-cost.ts` | A1–A3 context-budget guard | **todo 12-08..09** |
| `CONFIG-harness.json` | `cost.contextBudgetSoft/Hard` | **todo 12-08** (edit in a dedicated session) |
| `tests/test-context-budget.mjs` | A5 tests | **todo 12-09** |
| `HANDOFF_INSTRUCTION` checkpoint wording | B1 | **todo 12-10** |
| weekly audit script | E1 KPI block (in the automation's saved script) | **todo 12-10** |
| `bin/checkpoint-resume.sh` + `tests/test-checkpoint-chain.mjs` | B2/B3/B6 | **todo 12-12** |
| VERIFICATION.md rulings | adopt R3 (HANDOFF at cap), R1 as measurement rule, reject R2 cap | **todo 12-10** |

## 10. Expected outcome (from the measured levers — not hope)

- Post-fire churn $45 → **<$10/period** (steering delivers; E3 audit watches it).
- Marathon spend share 67% → **<40%** (A: context budget forces checkpoints).
- Net: **−40% spend within 2 weeks at constant tasks/day** — the weekly audit proves or
  dis-proves each number; E2 tunings only ever move on data.
