// @options: {"timeout_ms": 30000}
// @description P3.6 OTel GenAI interop: translate the savings ledger into the
// OpenTelemetry GenAI semantic conventions (gen_ai.* spans JSONL) so any
// vendor-neutral dashboard can consume our cost/fitness telemetry. No PII
// passes through (R: ZDR posture — model id and counts only).
// ARGS: { sinceDays?: 30, out?: "<path override>" }
// @tools: ctx_execute (shell)
const sinceDays = ARGS.sinceDays ?? 30;
const since = Date.now() - sinceDays * 864e5;
let rows = [];
try {
  const raw = String(await tools.ctx_execute({ language: "shell", code: `tail -2000 /Users/stanchito/.pi/codemode-savings/savings.jsonl`, timeoutMs: 20000, intent: "read savings ledger for OTel export" }));
  rows = raw.split("\n").map((l) => { const s = l.indexOf("{"); if (s < 0) return null; try { return JSON.parse(l.slice(l.lastIndexOf("{"))); } catch { return null; } }).filter(Boolean);
} catch { rows = []; }
const spans = rows.filter((r) => r.ts && new Date(r.ts).getTime() >= since).map((r) => ({
  // OTel GenAI semantic conventions (gen_ai.*)
  "time": r.ts,
  "span.name": r.runner ?? "gen_ai.script_execution",
  "gen_ai.system": r.model?.split("/")[0] ?? "openrouter",
  "gen_ai.request.model": r.model ?? null,
  "gen_ai.usage.input_tokens": r.tokens?.input ?? null,
  "gen_ai.usage.output_tokens": r.tokens?.output ?? null,
  "gen_ai.usage.cost": r.cost?.total ?? null,
  // our extensions map onto OTel attributes
  "pi.script.hash": r.scriptHash ?? null,
  "pi.script.kept_out_tokens": r.tokensEst ?? null,
  "pi.script.wall_ms": r.wallMs ?? null,
  "pi.script.child_calls": r.childCalls ?? null,
  "pi.script.is_error": r.isError ?? false,
}));
const out = ARGS.out || "/Users/stanchito/.pi/codemode-savings/otel-genai.jsonl";
try { await tools.ctx_execute({ language: "shell", code: `cat > ${out} <<'OTEOF'\n${spans.map((s) => JSON.stringify(s)).join("\n")}\nOTEOF`, timeoutMs: 10000, intent: "persist OTel GenAI spans" }); } catch { /* best-effort */ }
return { spans: spans.length, out, fields: Object.keys(spans[0] ?? { note: "no rows in window" }) };
