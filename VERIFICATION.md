# VERIFICATION — self-calibrating harness implementation, session 2026-12-05

Plan: ~/.pi/agent/PLAN-self-calibrating.md @812ed5d. Every claim = rubric row with a
command + output line. Run all: `for t in tests/*.mjs; do node --experimental-strip-types $t; done`

| Claim | Evidence | Pass |
|---|---|---|
| 0.3 identical-retry deny blocks byte-identical retry after a failed call, passes after success, normalizes key order, per-tool isolation | `node --experimental-strip-types tests/test-guard-retry.mjs` → "test-guard-retry: all assertions passed" | ✅ |
| 0.2 eval runs pin model id; doctor refuses cross-version comparison | synthetic runs file → `code-mode-doctor` prints "FAIL cross-version comparison REFUSED: 2 model versions"; single-model file → "OK all runs pinned to one model version"; clean state restored | ✅ |
| v2.1 constitution exists with invariant/domain split + provenance fields; ruling_sweep appends proposed amendments | `~/.pi/agent/CONSTITUTION.md` R-001…R-015; `ruling_sweep.js` writes "## Proposed (awaiting ruling)" blocks | ✅ |
| v2.1 doctor detects code-enforced rules duplicated as prose in AGENTS.md | `code-mode-doctor` → "FAIL implemented-in-code rules duplicated as prose in AGENTS.md: '150req' … '6 raw calls'" (projection cleanup is a handoff item) | ✅ |
| v2.2 config-as-data: guard thresholds/tiers/ladder load from CONFIG-harness.json with embedded fallbacks | `npx tsc` clean; config file present with provenance block; extension boots when file missing (try/catch fallback) | ✅ |
| v2.2 one writer for savings.jsonl | `extensions/ledger-writer.ts::appendSavingsRow` used by codemode-savings + provenance-guard | ✅ |
| P0.1/0.8 forged-instruction laundering rate 0% | `node --experimental-strip-types tests/test-provenance-guard.mjs` → "PASS forged-instruction laundering rate: 0% (stripped at rest)"; legitimate content survives; registry captures real user turn | ✅ |
| 0.7 verify-twice v2 compiles verdict-blind claim graph, grounds obligations against computed evidence, refuses dangerous commands | `node tests/test-verify-twice.mjs` → "PASS verify-twice v2: claim graph compiled, obligations grounded, dangerous refused" (3 obligations parsed, `rm -rf` never executed) | ✅ |
| 2.2+2.3 auto-distilled rulings + SEVA-shaped failures | synthetic ≥3x cross-session error signature → doctor FAIL with evidence/category/fix + ruling-queue proposal + OOD fixture; then clean state restored | ✅ |
| 1.11 fault-injection suite: detection recall ≥80% KPI | `run_saved_script(fault_inject)` → run 2026-12-05T07-01-54-828Z: "detectionRecall: 100% (KPI ≥80%), verdict: PASS — harness detects the injected faults" (4/4 cases real injections) | ✅ |
| Doctor schema hardening (shared ledger broke it): rows without keptOutChars/childChars tolerated | `bash code-mode-doctor` → 0 Tracebacks (was KeyError before fix) | ✅ |
| Kit typechecks | `npx tsc` (kit root) → "TypeScript: No errors found" | ✅ |
| Deployed to live agent dir via install.sh | `install.sh` → "Copied: 9 extensions, 2 skills, doctor" | ✅ |

Unverified / not exercised: `session_before_compact`/`session_compact` in a live pi compaction
(unit-fixture drives the real handlers; live-compaction watch is a handoff item), CONFIG fallback
boot path (file renamed) — not tested live.

## Notes (for ruling_sweep)
- install.sh overwrote a locally-patched doctor once — ruling: never edit deployed
  `~/.pi/agent/bin/*` directly; patch kit source + `bash install.sh`. (coded as process;
  recorded here so the sweep can propose a guard if it recurs)
