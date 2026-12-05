// @options: {"timeout_ms": 120000, "background": true}
// @description Memory humility benchmark (2.4, Reglos #40): any memory/retrieval
// layer in the stack must beat naive full-history retrieval before it earns its
// place. Runs a paired recall test: for each {query, needle}, (a) ctx_search
// over the memory/index layer, (b) naive full-history grep over session files.
// Recall per mode = fraction of queries whose needle appears in the result.
// Writes ~/.pi/agent/evals/memory-humility.json; doctor FAILs if the memory
// layer is in use without a fresh passing benchmark (≤90d, memory ≥ naive).
// ARGS: { queries: [{ q: "<search>", needle: "<substring that must surface>" }], sinceDays?: 30 }
// @tools: ctx_search, ctx_execute
const QUERIES = ARGS.queries ?? [
  { q: "self-calibrating handoff", needle: "verify-twice" },
  { q: "identical retry deny", needle: "Identical-retry" },
  { q: "config as data thresholds", needle: "CONFIG-harness" },
  { q: "fault injection suite recall", needle: "detectionRecall" },
];
const sinceDays = ARGS.sinceDays ?? 30;
const results = [];
for (const { q, needle } of QUERIES) {
  const mem = String(await tools.ctx_search({ queries: [q], scope: "project" })).slice(0, 120000);
  // FAIR two-step contract (2026-12-05 fix): the memory layer routes you to a
  // source — grade the FULL pipeline: hit text OR the named source files OR the
  // resumable pointer rows must contain the needle. Naive stays a flat grep.
  const namedSources = [...mem.matchAll(/^((?:~\S|\.\S)[^\s:]*)(?: #\d+)?:/gm)].map((m) => m[1]).slice(0, 6);
  const seqPointers = [...mem.matchAll(/ctx_resume\(seq: (\d+)\)/g)].map((m) => m[1]).slice(0, 2);
  let resumed = "";
  for (const seq of seqPointers) {
    try { resumed += String(await tools.ctx_resume({ seq: Number(seq) })) + "\n"; } catch { /* pointer may be stale */ }
  }
  const probeCorpus = [...namedSources];
  const sourceProbe = probeCorpus.length
    ? String(await tools.ctx_execute({
        language: "shell",
        code: `grep -rilF ${JSON.stringify(needle)} ${probeCorpus.map((s) => JSON.stringify(s)).join(" ")} 2>/dev/null | head -3`,
        timeoutMs: 20000, intent: "humility probe: follow named sources",
      })) : "";
  const naive = String(await tools.ctx_execute({
    language: "shell",
    code: `grep -rilF ${JSON.stringify(q.split(" ").slice(0, 4).join(" "))} $(ls -td ~/.pi/agent/sessions/*/* | head -30) ~/.pi/agent/hints 2>/dev/null | head -20`,
    timeoutMs: 25000, intent: "naive full-history retrieval (recent 30 session files)",
  })).slice(0, 8000);
  const memHit = mem.toLowerCase().includes(String(needle).toLowerCase()) || sourceProbe.trim().length > 0 || resumed.toLowerCase().includes(String(needle).toLowerCase());
  const naiveHit = naive.length > 0;
  results.push({ q, needle, sourcesFollowed: namedSources, seqPointers, memHit, naiveHit });
}
const memRecall = results.filter((r) => r.memHit).length / results.length;
const naiveRecall = results.filter((r) => r.naiveHit).length / results.length;
// Misrun guard (2026-12-05): ctx_search scope=project is cwd-relative. From a
// session rooted elsewhere (e.g. an Orca bot home) every query returns no rows
// and no named sources — writing that as a fail record would trip doctor. Fail
// loudly instead of persisting.
if (results.every((r) => !r.memHit && !r.sourcesFollowed.length && !r.seqPointers.length)) {
  return { verdict: "MISRUN — project scope empty: ctx_search is cwd-relative; run this from a session rooted in ~/.pi/agent. No record written.", memRecall: `${(memRecall * 100).toFixed(0)}%`, naiveRecall: `${(naiveRecall * 100).toFixed(0)}%`, misses: results.map((r) => r.q) };
}
const record = { ts: new Date().toISOString(), sinceDays, memRecall, naiveRecall, verdict: memRecall >= naiveRecall ? "pass" : "fail", results };
try {
  await tools.ctx_execute({
    language: "shell",
    code: `mkdir -p ~/.pi/agent/evals && cat > ~/.pi/agent/evals/memory-humility.json <<'MHEOF'\n${JSON.stringify(record)}\nMHEOF`,
    timeoutMs: 10000, intent: "persist humility benchmark record",
  });
} catch { /* best-effort */ }
return {
  memRecall: `${(memRecall * 100).toFixed(0)}%`,
  naiveRecall: `${(naiveRecall * 100).toFixed(0)}%`,
  verdict: record.verdict === "pass" ? "PASS — memory layer earns its keep" : "FAIL — naive full-history beats the memory layer (2.4)",
  misses: results.filter((r) => !r.memHit).map((r) => `${r.q} (needle "${r.needle}")`),
};
