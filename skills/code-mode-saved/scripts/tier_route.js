// @description Tier router (R-005 v2, 2026-12-08): classify dispatch tasks as script-only / rote (local-flash ladder) / judgment (prime direct). Deterministic keyword heuristics on ARGS.tasks; returns tier + reason per task. No tool calls.
// R-005 v2: judgment-heavy subtasks (reconciliation, ambiguous specs, design reasoning) dispatch prime DIRECTLY; rote ops take script -> local -> flash; bulk/loop shapes go script-first regardless of tier.
const JUDGMENT = /\breconcil|rebalance|ambigu|trade[- ]?off|design|architect|decide|why |should we|interpret|policy|refactor strategy|root[- ]?cause|risk|review (architecture|approach)|rebalance|allocate|early[- ]?bird|count.*against|plan\b/i;
const SCRIPT = /\bbulk|loop over|fan[- ]?out|batch|for each|all (rows|pages|issues|files|hosts)|crawl|enumerate|migrate|insert|update.*(rows|records)|seed|backfill|sweep/i;
const ROTE = /\brename|copy|move|commit|push|tag|format|lint|typo|list|ls |read |cat |run (test|build|check)|install|sync|reindex|version bump|changelog|cherry[- ]?pick|rebase(?!.*conflict)|merge(?!.*conflict)/i;

function classify(task) {
  const t = String(task);
  const conflict = JUDGMENT.test(t) && SCRIPT.test(t);
  if (conflict) return { tier: "prime-script", reason: "judgment content in a bulk shape — script the data path, prime the decision; never flash this split" };
  if (JUDGMENT.test(t)) return { tier: "prime", reason: "judgment-heavy (R-005 v2: prime direct, no flash-first detour)" };
  if (SCRIPT.test(t)) return { tier: "script", reason: "bulk shape — write ONE deterministic script; no model tier needed for the loop itself" };
  if (ROTE.test(t)) return { tier: "local-then-flash", reason: "rote shape — local tier proposals first, flash fallback, per R-005 rung 2" };
  return { tier: "flash", reason: "default routine work — flash with churn guard (R-010 v2) bounding spend" };
}

const tasks = ARGS.tasks ?? (ARGS.task ? [ARGS.task] : []);
if (!tasks.length) return { error: "pass ARGS.tasks: ['...', ...] (or ARGS.task)" };
const out = tasks.map((t) => ({ task: String(t).slice(0, 80), ...classify(t) }));
const summary = out.reduce((a, o) => { a[o.tier] = (a[o.tier] ?? 0) + 1; return a; }, {});
return { summary, routes: out };
