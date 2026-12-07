# PLAN — Token Economics Without Productivity Loss

**2026-12-07 · based on measured data: $823.85 all-time, $35.06 last 7d, 9,483 req/7d, 98% flash, CH99.9%**
**Validation: tests/test-steer-delivery.mjs + weekly ledger audit (auto-weekly-ledger-audit-run-2)**

## 1. The diagnosis — where the money actually goes

| Driver | Share | Evidence |
|---|---|---|
| **Context length × requests** (marathons >150 req) | **67% of spend** ($549/$824) | 361 sessions; median $0.0039/req — cheap per request, expensive by accumulation |
| **Post-fire churn** (work after a "stop" order) | $45.15 total, median $0.79/session, only 4/38 stopped | Ledger guardFired rows — root cause was silent steering (fixed 12-06) |
| **Raw-call streaks** | $41 (5%) | 985 ladder fires across 58 sessions — no single culprit |
| Cache reads | 99.9% hit rate | Status bar — caching works; the bill is context × requests |

**Key structural fact:** the 1M-token model window means pi's auto-compaction never triggers.
Sessions grow to 400–800k tokens; with cache-reads at ~0.1×, **every extra request in a long
session re-bills the whole context**. Cost/request rises ~linearly with session length while
quality/latency degrade. Industry practice (and pi's own design) is *deliberate compaction at
thresholds* — we never set them.

## 2. The principle — checkpoint, don't stop

Every guard either **saves a turn** (batching coaching), **saves wall-clock** (held-turn blocks),
or **buys a cheap continuation** (checkpoint + resume). Nothing halts a task without handing its
state forward. Productivity is preserved because state is never lost — it is *transferred*.

**The economic identity we exploit:** cost ≈ Σ(context_len(i) × price). Two levers, both
productivity-positive:
1. **Fewer requests per unit of work** — batching one script replaces 6 round trips.
2. **Smaller context per request** — compact or resume fresh instead of dragging 800k tokens.

## 3. Workstreams

### A. Context budget guard (the missing lever — biggest impact)
The status bar already shows `%/1.0M`. Add to `openrouter-workspace-cost.ts`:
- **Soft cap 25% (250k):** toast + steer "checkpoint soon — finish the step, compact or hand off."
- **Hard cap 40% (400k):** steer HANDOFF/checkpoint (marathon-grade, once per session).
- Rationale: at 400k context, one flash request bills ~2× the entire $0.0039 median of a
  fresh session. Compaction or handoff at 400k pays for itself within ~2 requests.

### B. Checkpoint-and-resume replaces stop (already half-landed)
- Rewrite `HANDOFF_INSTRUCTION` ending: "…write HANDOFF.md, commit, and END THE SESSION —
  a fresh session resumes from it via ctx_search" (drop the bare "stop").
- Marathon/churn guards keep this text; ladder/repeat/sleep-poll keep coaching.
- Measure with the weekly audit: tasks/day must not drop; post-fire churn is the KPI.

### C. Keep what works (validated this week)
- Steering delivery via `steer.ts` (sticky bind, 10-min coalescing, 6/hour cap) — the single
  biggest fix; killed the $45-churn spin.
- Held-turn blocks on bash/ctx_execute long-waits — each blocked pattern was 2–10 min of
  dead wall-clock; blocking is a speed feature.
- Flash default + prime gate (R-005). Do not tighten flash caps: unattended $1.5/100-req
  is ~4× the median session cost; tighten only for premium tiers (already the case).

### D. Rejected proposals (with evidence — do not revisit without new data)
- Tighter raw-call cap (6→4): ladder-fired sessions = 5% of spend; more steer noise for
  negligible savings.
- Lower marathon thresholds now: churn was a delivery bug, not a threshold bug. Re-measure
  post-fix (workstream E), lower only if median post-fire churn still >$0.50.

### E. Measurement & auto-tuning (weekly audit, already automated)
- **KPI 1 (economics):** $/day and $/task — target −40% in 2 weeks vs Dec baseline.
- **KPI 2 (productivity):** tasks/day and time-to-task-completion — must hold or improve.
- **Churn ledger:** every `guardFired` row already records costAtFire; audit flags any
  session with >$0.50 churn after its last fire → that is the signal to tune thresholds.

## 4. Rollout order (risk-sorted)

| Step | Change | Risk | When |
|---|---|---|---|
| 1 | HANDOFF_INSTRUCTION → checkpoint wording | none (text) | now |
| 2 | Context-budget guard (A) | low — steer-only, no block | this week |
| 3 | Weekly audit rules update (adopt R3+R1-measure, reject R2-cap) | none | next run |
| 4 | Auto-resume for unattended handoffs (Orca saved-resume-origin) | medium | after 2 wks of data |

## 5. Explicitly protected (the productivity guarantee)
- No hard blocks except held-turn shapes (proven time-wasters).
- Max 6 steers/hour/session — a grinding session meets ~one line of coaching per 10 min.
- Flash thresholds stay generous — doing *more* work on the cheap tier is never punished.
- Compaction/handoff are always model-visible one-step operations, not dead-ends.

## 6. Expected outcome (from the measured levers)
- Post-fire churn $45 → <$10 (steering now delivers).
- Marathon share 67% → <40% (context budget + checkpoints).
- Net spend −40% at constant tasks/day, verified by the weekly audit, not assumed.
