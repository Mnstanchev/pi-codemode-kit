# HANDOFF — loop-engineering hardening (2026-12-11) — resume from here

## Request
User: "Fix our harness and pi-codemode-kit — codebase discovery, no hallucination even for flash models", then "verify all and do all", then deep-research on loop-engineering best practices, then "FIX ALL" for the gaps found.

## DONE + verified (kit @ this commit; all kit-side, NOT all deployed)
- R-018 grounding guard (extensions/grounding-guard.ts + lib/grounding.mjs, discovery-gate fix, session-start degraded/contract) — DEPLOYED, pushed earlier (kit 8795a87, agent 47e05b4). Live eval glm-5.3-flash: 10/10 after grader fix, 0 graph-first false blocks.
- bin/typecheck.sh — typechecks against REAL pi types (self-test plants an error). Found a real bug (openrouter-workspace-cost.ts `ctx.sendUserMessage?.` silent no-op → now injectSteering) and 15 more type errors → all fixed. `bin/typecheck.sh` = OK on 11 files. (KIT ONLY — not deployed.)
- Doom-loop ladder: identical-retry deny now counts consecutive denies; 6th → block + terminate:true ("DOOM LOOP STOP"); whitespace-trim normalization; CONFIG-harness.json identicalRetry.stopAt=6 (agent dir, uncommitted there). tests/test-guard-retry.mjs extended (pass). (KIT ONLY.)
- bin/tasks.mjs + tasks.json: JSON status list, only mutator is `tasks.mjs set`, `check` detects TASKS.md drift. Tested in a temp dir; tasks.json initialised (40 tasks).
- bin/code-mode-doctor: new section "loop safety" (OpenRouter key credit limit + discovery-eval freshness/pass-rate). Verified output (KIT ONLY).
- bin/discovery-eval.js: --auto REAL,FAKE (any repo), --graph-first on|off (ablation via env PI_GROUNDING_GRAPHFIRST=0, deployed guard honours it), --tag, --dry. Deployed guard has the env switch + cwd in block log.
- Tests green (guard-retry, steer-delivery, context-budget, grounding, runner-hold, taint-write, negative-cases, provenance-guard).

## FINDINGS
- OpenRouter key has NO credit limit (usage $722 total, ~$3.9/day). USER DECISION needed: set a limit (~3x daily avg). Not done — externally visible billing change.
- Gate may not be load-bearing for glm-5.3-flash (0 blocks fired in the 10-case run) → ablation runs below decide it.

## IN FLIGHT (background; may have finished or died when this session ends)
6 concurrent discovery-eval runs launched ~08:xx; outputs /tmp/disc/r/{1..6}.out, graded rows appended to evals/discovery-runs.jsonl (fields: tag, model, repo, graphFirst, ok, reasons). Tags: ds-kit-on/off (deepseek-v4.1-flash), glm-amabel-on/off (bg-amabelworld, indexed), glm-unindexed-on (windows-files-locker, no graph index), gemini-kit-on (~google/gemini-flash-latest). Snapshot at handoff:
R1: 0 cases done, 0 FAIL
R2: 0 cases done, 0 FAIL
R3: 1 cases done, 1 FAIL
R4: 0 cases done, 0 FAIL
R5: 0 cases done, 0 FAIL
R6: 0 cases done, 0 FAIL
Concurrency caveat: earlier note says concurrent pi runs cross-contaminate; failures must be inspected (python one-liner over evals/discovery-runs.jsonl by tag) and rerun sequentially with --only N before being believed. R3's first row FAILed ("did not cite a file that really contains calculateTemplateMetrics") — check whether real miss or contamination.

## NEXT STEPS (in order)
1. Read results: group evals/discovery-runs.jsonl by tag since this commit; compare graphFirst on vs off (pass rate + graph-first-block decisions in ~/.pi/codemode-savings/decisions/*, detail has cwd=). Decide: keep gate, loosen (lib/grounding.mjs), or default graphFirst=false for strong models. Record in VERIFICATION.md.
2. Deploy kit→agent per R-016: `bash ~/pi-codemode-kit/install.sh` ONLY AFTER diffing deployed vs kit for openrouter-workspace-cost.ts and secret-guard.ts (they drifted before; deployed may hold newer unsynced edits). DO NOT run bin/sync-back.sh first: it copies deployed→kit and would overwrite this session's kit-only edits (openrouter-workspace-cost.ts, saved-runner.ts, code-mode-doctor).
3. Wire gates: add `bin/typecheck.sh` and `node bin/tasks.mjs check` to sync-back.sh verify block; add R-008 amendment (stopAt rung) + R-019 (typecheck/tasks lock) to CONSTITUTION.md; commit ~/.pi/agent (CONFIG-harness.json identicalRetry.stopAt is uncommitted there).
4. Sprint contract: add a CONTRACT section (generator+evaluator agree checkable "done" criteria before coding; evaluator calibrated with few-shot + skeptical) to templates/worker-spec-template.md and the harness skill Part 3 spec template (was mid-inspection; no edit made).
5. Write docs/loop-engineering-2026.md from the research (sources: langchain.com/blog/the-art-of-loop-engineering; anthropic.com/engineering/effective-harnesses-for-long-running-agents and harness-design-long-running-apps; openai.com/index/harness-engineering; martinfowler.com/articles/harness-engineering.html; openrouter.ai/blog/tutorials/ai-agent-infinite-loop). Page text cached in ~/.pi/research-loop/*.txt (web_fetch returned HTTP 410; fetched with urllib).
6. Ruling sweep + sync-back + push; ask user about the key credit limit.

## Unverified
Other-model/other-repo eval results (pending above); unindexed-repo gate behaviour; deployed copies of typecheck/doom-ladder changes (not deployed).
