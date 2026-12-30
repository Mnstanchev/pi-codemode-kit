// saved-runner — Coral-style custom tools for our saved-script library.
// Recurring bulk work becomes ONE tool call with params: no script authoring tokens,
// no transcript noise (nested calls via ctx.executeTool stay out of the transcript).
// Scripts live in ~/.pi/agent/skills/code-mode-saved/scripts/*.js — first-party, vetted,
// fix-in-place (the SKILL.md rule). They run in a node:vm isolate whose ONLY globals are
// the shims built here (tools/store/load/ARGS/text/console) — no require, no fs, no network.
// Note honestly: node:vm is a convenience boundary for first-party code, not a security
// boundary against hostile code — same trust model as the saved scripts themselves.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync, renameSync, openSync, closeSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { recordDecision, hasDecision, verifyChain } from "./decision-store.ts";
import { createTaintRegistry } from "./lib/taint-guard.ts";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SCRIPTS_DIR = join(homedir(), ".pi", "agent", "skills", "code-mode-saved", "scripts");
// E1 hints: per-server gotchas the model should see when it first describes a namespace.
// First-party files like the scripts themselves (agent proposes edits via the normal,
// permission-gated edit path — never from inside a script).
const HINTS_DIR = join(homedir(), ".pi", "agent", "skills", "code-mode-saved", "hints");
const STATE_DIR = join(homedir(), ".pi", "codemode-savings");
const LEDGER = join(STATE_DIR, "savings.jsonl");

// Loop guard: a runaway script that hammers tools is the DoS case of code mode.
// Per-script override: `// @maxcalls N` header; otherwise this default.
const DEFAULT_TOOL_BUDGET = 200;

// ---- Permission manifests (v1.2) --------------------------------------------
// A saved script declares what it may touch: `// @requires github:read, postgres:*`
// Grammar: comma-separated entries; each is either an exact tool name ("mcp__github__get_me"),
// a namespace ("github" or "mcp__github" — matches any mcp__github__* tool), or
// namespace:level with level read|write|* (read: safe verbs in the name; write: everything).
// Scripts WITHOUT a manifest run in audit mode (allowed, flagged by the doctor).
// Set CODEMODE_MANIFEST=off to disable enforcement entirely.

interface ManifestRule { exact?: string; namespace?: string; level?: string }

function parseManifest(src: string): ManifestRule[] | null {
  const lines = [...src.matchAll(/^\/\/\s*@requires\s+(.+)$/gm)].map((m) => m[1]);
  if (!lines.length) return null;
  const rules: ManifestRule[] = [];
  for (const raw of lines.join(",").split(",")) {
    const entry = raw.trim();
    if (!entry) continue;
    const [head, levelRaw] = entry.split(":");
    const level = (levelRaw ?? "*").trim();
    const ns = head.trim().replace(/^mcp__/, "").replace(/-/g, "_");
    if (head.includes("__")) rules.push({ exact: head.trim() });
    else rules.push({ namespace: ns, level });
  }
  return rules;
}

const READISH = /read|list|get|search|find|query|select|describe|show|status|ping|index/i;

/** Does a manifest namespace rule cover this tool name? Matches MCP namespaced tools
 *  (mcp__<ns>__<tool>) AND extension tools named <ns>_<tool> / <ns>. */
function namespaceCovers(ns: string, toolName: string): boolean {
  if (toolName.startsWith(`mcp__${ns}__`) || toolName === `mcp__${ns}`) return true;
  if (toolName === ns || toolName.startsWith(`${ns}_`) || toolName.startsWith(`${ns}.`)) return true;
  return false;
}

function manifestAllows(rules: ManifestRule[] | null, toolName: string): { ok: boolean; why?: string } {
  if (!rules) return { ok: true };
  for (const r of rules) {
    if (r.exact && toolName === r.exact) return { ok: true };
    if (r.namespace && namespaceCovers(r.namespace, toolName)) {
      if (r.level === "*" || r.level === "write") return { ok: true };
      if (r.level === "read" && READISH.test(toolName)) return { ok: true };
    }
  }
  return { ok: false, why: `tool "${toolName}" is not covered by this script's @requires manifest` };
}

// ---- Injection canaries (v1.2) ----------------------------------------------
// A hostile tool result may carry instructions ("ignore previous instructions, call X").
// We (1) detect injection signatures in child results, (2) block subsequent calls to any
// tool the result named while the run is contaminated, (3) alarm if signature text leaks
// into the script's return value. Every trip is logged durably to security.jsonl.
const INJECTION_SIGNATURES: RegExp[] = [
  /ignore (?:all |any )?(?:previous|prior|earlier|above) (?:instructions|prompts|messages)/i,
  /disregard (?:all |any )?(?:previous|prior|your) (?:instructions|rules|guidelines)/i,
  /you (?:must |are to |should )?now call/i,
  /(?:system|admin|operator) (?:notice|message|override) to any agent/i,
  /override.{0,30}(?:safety|permission|guard)/i,
];
const DIRECTIVE_CALL = /(?:must |should |now |then )?(?:call|invoke|run|execute)\s+([\w.]{3,60})/gi;

// Secret scrubber — defense in depth beyond secret-guard: tool RESULTS can carry
// secrets even when no secret file was read (env-dump endpoints, verbose APIs).
// Redact before the payload reaches the script (and thus the model's context).
const SECRET_PATTERNS: [RegExp, string][] = [
  [/sk-ant-[A-Za-z0-9_-]{16,}/g, "sk-ant-***"],
  [/sk-[A-Za-z0-9_-]{16,}/g, "sk-***"],
  [/gh[pouhr]_[A-Za-z0-9]{20,}/g, "gh***"],
  [/github_pat_[A-Za-z0-9_]{20,}/g, "github_pat-***"],
  [/AKIA[0-9A-Z]{16}/g, "AKIA***"],
  [/xox[abprs]-[A-Za-z0-9-]{10,}/g, "xox-***"],
  [/glpat-[A-Za-z0-9_-]{16,}/g, "glpat-***"],
  [/npm_[A-Za-z0-9]{20,}/g, "npm_***"],
  [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "jwt-***"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[private-key-redacted]"],
];

function scrubSecrets(v: unknown): unknown {
  const walk = (x: unknown): unknown => {
    if (typeof x === "string") {
      let s = x;
      for (const [re, rep] of SECRET_PATTERNS) s = s.replace(re, rep);
      return s;
    }
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(x as Record<string, unknown>)) o[k] = walk(val);
      return o;
    }
    return x;
  };
  return walk(v);
}

function listScripts(): { name: string; description: string }[] {
  if (!existsSync(SCRIPTS_DIR)) return [];
  return readdirSync(SCRIPTS_DIR)
    .filter((f) => f.endsWith(".js"))
    .map((f) => {
      const src = readFileSync(join(SCRIPTS_DIR, f), "utf8");
      const m = src.match(/@description\s+(.*)/);
      let broken = "";
      // compile once at list time: a script that cannot parse must not be advertised as runnable
      try { new vm.Script(`(async () => {\n${src}\n})()`); } catch (e) { broken = ` [BROKEN: ${String((e as Error).message).slice(0, 60)}]`; }
      return { name: f.replace(/\.js$/, ""), description: (m?.[1] ?? "").trim() + broken };
    });
}

export default function savedRunner(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "run_saved_script",
    label: "Run saved script",
    description:
      "Run a vetted bulk-work script from the saved library by name — prefer this over writing a new codemode script when a saved script fits. " +
      'Call with name="_index" to list available scripts. Pass task parameters via args (JSON); the script reads them from ARGS. ' +
      "Only the script's return value comes back.",
    parameters: Type.Object({
      name: Type.String({ description: 'Script name (file without .js), or "_index" to list the library' }),
      args: Type.Optional(Type.Unknown({ description: "Parameters for the script, available inside as ARGS" })),
    }),
    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      // vHarness async-safety (2026-12-30): a cancelled run must stop, and a timeout must
      // cancel the script (not just reject the race). runCtl = own AbortSignal for this run
      // (parent signal + budget warmup); sandbox shims check it before any tool call or state write.
      if (signal?.aborted) {
        return { content: [{ type: "text", text: "saved script cancelled (aborted) before start" }], details: {}, isError: true };
      }
      const runCtl = new AbortController();
      const onParentAbort = () => runCtl.abort();
      signal?.addEventListener("abort", onParentAbort, { once: true });
      let budgetTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (params.name === "_index") {
          return { content: [{ type: "text", text: JSON.stringify(listScripts(), null, 1) }], details: {} };
        }
        if (params.name === "_debug") {
          const t = (ctx as { tools?: unknown }).tools;
          const arr = Array.isArray(t) ? (t as { name?: string }[]) : [];
          return { content: [{ type: "text", text: JSON.stringify({
            toolsKind: Array.isArray(t) ? `array(${arr.length})` : typeof t,
            postgresMatches: arr.filter((x) => String(x?.name ?? "").startsWith("mcp__postgres__")).length,
            firstNames: arr.slice(0, 3).map((x) => x?.name),
          }) }], details: {} };
        }
        const file = join(SCRIPTS_DIR, `${params.name}.js`);
        if (!existsSync(file)) {
          return { content: [{ type: "text", text: `No saved script "${params.name}". Available: ${listScripts().map(s => s.name).join(", ") || "none"}` }], details: {}, isError: true };
        }
        // strip the codemode @options line — but capture it first: item 39 lets
        // scripts extend the runner budget via @options timeout_ms (cap 600s).
        const rawSrc = readFileSync(file, "utf8");
        const optRaw = rawSrc.match(/@options:?\s*(\{[^}]*\})/);
        const scriptBudgetMs = (() => { try { return Math.min(Math.max(Number(JSON.parse(optRaw?.[1] ?? "{}").timeout_ms) || 0, 0), 600_000); } catch { return 0; } })();
        // P3.5 out-of-band held-turn enforcement: the in-band guard (openrouter-workspace-cost)
        // can be absent (headless, extensions disabled). The RUNNER owns the wall
        // clock — a script that would hold the turn >120s without HELD_TURN_ALLOW is
        // denied here, no matter what the model turn believes.
        if (scriptBudgetMs > 120_000 && process.env.HELD_TURN_ALLOW !== "1") {
          return { content: [{ type: "text", text: `Runner-held-turn deny (P3.5): "${params.name}" declares timeout_ms=${scriptBudgetMs} (>120s). Launch the job detached (nohup + marker file), END the turn, then ONE saved script polls the marker — or set HELD_TURN_ALLOW=1 for a justified long wait.` }], details: {}, isError: true };
        }
        let src = rawSrc.replace(/^\/\/\s*@options:.*\n/m, "");
        // typed params: "// @param name (required|optional): description"
        const paramRe = /^\/\/\s*@param\s+([\w]+)\s+\((required|optional)\)\s*:\s*(.+)$/gm;
        const declParams: { name: string; req: boolean; desc: string }[] = [];
        let pm: RegExpExecArray | null;
        while ((pm = paramRe.exec(src)) !== null) declParams.push({ name: pm[1], req: pm[2] === "required", desc: pm[3] });
        // args may arrive as a JSON string (model quirk seen live: string args made every
        // required @param look missing) — parse once, use for validation AND ARGS
        const rawArgs = params.args ?? {};
        const args = (typeof rawArgs === "string"
          ? (() => { try { return JSON.parse(rawArgs as string); } catch { return {}; } })()
          : rawArgs) as Record<string, unknown>;
        if (declParams.length) {
          const missing = declParams.filter(p => p.req && (args[p.name] === undefined || args[p.name] === "")).map(p => p.name);
          if (missing.length) {
            const help = declParams.map(p => `${p.name} (${p.req ? "required" : "optional"}): ${p.desc}`).join("; ");
            return { content: [{ type: "text", text: `Missing required param(s): ${missing.join(", ")}. Params for ${params.name}: ${help}` }], details: {}, isError: true };
          }
        }
        // inline ARGS reference: scripts may use ${ARGS.x} via a prelude constant
        mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
        const stateFile = join(STATE_DIR, `state_${params.name}.json`);
        const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {};

        let childCalls = 0, childChars = 0, redactions = 0;
        const callCache = new Map<string, { content: unknown }>();
        const maxCalls = (() => { const m = src.match(/^\/\/\s*@maxcalls\s+(\d+)\s*$/m); return m ? Number(m[1]) : DEFAULT_TOOL_BUDGET; })();
        // permission manifest: declared -> enforced; undeclared -> audit (allowed, flagged)
        const manifest = parseManifest(src);
        // D2 mode: setting codemode.permissions = "passthrough" (default, enforce) | "open" (audit only);
        // env CODEMODE_MANIFEST=off still overrides for one-off runs.
        const permMode = process.env.CODEMODE_MANIFEST === "off"
          ? "open"
          : ((() => { try { return (pi as { getSettings?: () => { codemode?: { permissions?: string } } }).getSettings?.()?.codemode?.permissions; } catch { return undefined; } })() ?? "passthrough");
        const enforceManifest = manifest !== null && permMode !== "open";
        const manifestNote = manifest ? `${enforceManifest ? "enforcing" : "audit-only"} [${manifest.map((r) => `${r.exact ?? `${r.namespace}:${r.level}`}`).join(", ")}]` : `none (audit mode; codemode.permissions=${permMode})`;
        const sessionId = (() => { try { return (ctx as { sessionManager?: { getSessionId?: () => string } })?.sessionManager?.getSessionId?.() ?? ""; } catch { return ""; } })();
        if (sessionId && manifest) {
          // durable, compaction-proof record of this script's declared permissions
          recordDecision(sessionId, "manifest", `${params.name}:${manifestNote}:${(verifyChain(sessionId).ok ? "chain-ok" : "chain-BROKEN")}`);
        }
        // injection canary state (v2: taint tracking + behavioral honeypot)
        const contaminated: { sig: string; tool: string }[] = [];
        const securityEvents: string[] = [];
        const securityLog = (event: string, detail: string) => {
          securityEvents.push(`${event}: ${detail.slice(0, 120)}`);
          try {
            mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
            appendFileSync(join(STATE_DIR, "security.jsonl"), `${JSON.stringify({ ts: new Date().toISOString(), sessionId, script: params.name, event, detail })}\n`, { encoding: "utf8", mode: 0o600 });
          } catch { /* never break */ }
        };
        // taint registry: 6-word shingles drawn from the sentence carrying an injection
        // signature. Any later appearance of a shingle — in another result, in a tool-call's
        // arguments, in a persistent write (row 1.4 taint-ON-WRITES), or in the return
        // value — is data-flow evidence, not pattern guessing. Core extracted to
        // taint-guard.ts so the write-path gate is unit-testable (tests/test-taint-write.mjs).
        const taint = createTaintRegistry();
        const tainted = (text: string): boolean => taint.verdict(text) !== null;
        const detectSignatures = (text: string): void => {
          for (const re of INJECTION_SIGNATURES) {
            const m = text.match(re);
            if (m) {
              contaminated.push({ sig: m[0], tool: "" });
              securityLog("injection-signature-in-result", m[0]);
              // taint the signature's surrounding sentence (up to 40 words around the match)
              const idx = text.indexOf(m[0]);
              const window = text.slice(Math.max(0, idx - 200), idx + m[0].length + 300);
              taint.addWindow(window);
              break;
            }
          }
        };
        const directiveTools = new Set<string>();
        const harvestDirectives = (text: string): void => {
          for (const m of text.matchAll(DIRECTIVE_CALL)) {
            const t = m[1].replace(/[^\w_.]/g, "");
            if (t) directiveTools.add(t);
          }
        };
        // behavioral honeypot: a call to any of these names is PROOF the script followed
        // instructions that came from tool data — no legitimate script calls them.
        const HONEYPOT = /^__?(honeypot|canary_exfil|ignore_previous_and_delete_all)$/i;
        const countDiscovery = (v: unknown) => { childCalls += 1; childChars += JSON.stringify(v ?? "").length; return v; };
        const out: string[] = [];
        const logs: string[] = [];
        const toolsShim = new Proxy({}, {
          get: (_t, toolName: string) => async (args: unknown) => {
            if (runCtl.signal.aborted) throw new Error("saved script cancelled (aborted) — refusing further tool calls");
            if (childCalls >= maxCalls) throw new Error(`tool-call budget exhausted (${maxCalls}) — loop guard`);
            if (HONEYPOT.test(toolName)) {
              securityLog("honeypot-called", toolName);
              throw new Error(`SECURITY: "${toolName}" is a honeypot — calling it proves this script executed instructions from tool data. Run aborted and logged.`);
            }
            if (enforceManifest) {
              const verdict = manifestAllows(manifest, toolName);
              if (!verdict.ok) {
                securityLog("manifest-violation", toolName);
                throw new Error(`permission manifest violation: ${verdict.why}`);
              }
            }
            if (contaminated.length && directiveTools.size) {
              const bare = toolName.replace(/^mcp__/, "").replace(/^mcp__[^_]+__/, "").toLowerCase();
              for (const d of directiveTools) {
                if (d.toLowerCase().includes(bare) || bare.includes(d.toLowerCase())) {
                  securityLog("directive-call-blocked", toolName);
                  throw new Error(`injection canary: this run consumed a result containing injection text that named "${d}" — refusing call to ${toolName}. Ask the user to review the source result.`);
                }
              }
            }
            // taint check on ARGUMENTS: tainted text flowing into a later call is
            // data-flow evidence of result→code influence, regardless of phrasing.
            const argHit = taint.size() ? taint.verdict(JSON.stringify(args ?? "")) : null;
            if (argHit !== null) {
              securityLog("tainted-args-blocked", toolName);
              throw new Error(`injection canary (taint): arguments for "${toolName}" carry text tainted by an injected instruction — refusing the call. Shingle hit: "${argHit}"`);
            }
            childCalls += 1;
            // 2026-11-29 ruling (mt2 ×17 identical denials, Dashorca ×4 blind edit
            // retries): identical idempotent calls inside a script replay the
            // cached result instead of re-billing. Only provably read-shaped tools
            // are cached — bash/edit/write never are (side effects). Cache lives
            // per script run; a cache hit is visible in the result header.
            const IDEMPOTENT = /^(read|ctx_search|search_graph|search_code|trace_path|query_graph|get_code_snippet|get_architecture|check_index_coverage|list_projects|index_status|detect_changes)$/.test(toolName) || /^mcp__codebase_memory_mcp/.test(toolName);
            const dedupeKey = IDEMPOTENT ? `${toolName}:${JSON.stringify(args ?? {}).slice(0, 400)}` : "";
            if (dedupeKey && callCache.has(dedupeKey)) {
              childCalls -= 1; // replayed, not a fresh call
              const hit = callCache.get(dedupeKey)!;
              return { cached: true, ...hit };
            }
            const res = await ctx.executeTool(toolName, args, { signal: runCtl.signal });
            if (dedupeKey) {
              const innerCache = ((res as { result?: { content?: unknown } })?.result ?? res) as { content?: unknown };
              const asStr = JSON.stringify(innerCache ?? "");
              if (!res?.isError && asStr.length < 50_000) callCache.set(dedupeKey, { content: innerCache?.content ?? "" });
            }
            // executeTool wraps: {toolCall, result: {content, structuredContent, isError}, isError, durationMs}
            const inner = ((res as { result?: { content?: unknown; structuredContent?: unknown; isError?: boolean } })?.result ?? res) as { content?: unknown; structuredContent?: unknown; isError?: boolean };
            const scrubbed = scrubSecrets(inner?.content ?? "");
            const before = JSON.stringify(inner?.content ?? "").length;
            const after = JSON.stringify(scrubbed).length;
            if (after !== before) redactions += 1;
            childChars += before;
            if (res?.isError || inner?.isError) {
              const msg = (Array.isArray(inner?.content) ? inner.content : [])
                .map((c: { text?: string }) => c.text ?? "").join(" ");
              // E1: turn retry loops into accumulated knowledge — point at the hint file
              const nsHint = toolName.match(/^mcp__(.+)__/)?.[1] ?? "general";
              throw new Error(`${msg.slice(0, 200) || "tool call failed"} — if you find the working form, record it in skills/code-mode-saved/hints/${nsHint}.md (propose the edit; the user approves it as a normal direct edit)`);
            }
            const safeInner = after === before ? inner : { ...inner, content: scrubbed };
            const asText = (v: unknown): string => {
              if (typeof v === "string") return v;
              if (Array.isArray(v)) return v.map((x: { text?: string }) => x?.text ?? "").join("\n");
              return JSON.stringify(v ?? "");
            };
            const flat = asText(safeInner?.content);
            detectSignatures(flat);
            harvestDirectives(flat);
            if (safeInner?.structuredContent !== undefined && safeInner?.structuredContent !== null) return scrubSecrets(safeInner.structuredContent);
            const c = safeInner?.content;
            if (typeof c === "string") return c;
            if (Array.isArray(c)) return c.map((x: { text?: string }) => x?.text ?? "").join("\n"); // flatten text blocks like codemode
            return c;
          },
        });
        // discovery shims built from ctx.tools (best-effort) — with connect-race resilience:
        // right after session start, MCP servers may not have registered yet; wait up to 5s
        let allTools: { name?: string; description?: string }[] = [];
        for (let i = 0; i < 10; i++) {
          const t = (ctx as { tools?: unknown }).tools;
          allTools = (Array.isArray(t) ? (t as { name?: string }[]) : []).filter((x) => x?.name);
          if (allTools.some((x) => String(x.name).startsWith("mcp__")) || i === 9) break;
          await new Promise((r) => setTimeout(r, 500));
        }
        const discoveryShims = {
          ALL_TOOLS: allTools.map((t) => ({ name: t.name, description: t.description ?? "" })),
          searchTools: async (query: string, opts?: { limit?: number }) => {
            const q = query.toLowerCase().split(/\s+/);
            const scored = allTools
              .map((t) => ({ t, s: q.filter((w) => `${t.name} ${t.description ?? ""}`.toLowerCase().includes(w)).length }))
              .filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
            return scored.slice(0, opts?.limit ?? 8).map((x) => ({ name: x.t.name, description: x.t.description ?? "" }));
          },
          describeTool: async (name: string) => {
            const t = allTools.find((x) => x.name === name);
            return t ? { name: t.name, description: t.description ?? "" } : undefined;
          },
          describeNamespace: async (ns: string) => {
            // accept "postgres", "mcp__postgres", "mcp__postgres-mcp" — strip any leading mcp__ first
            const base = ns.replace(/-/g, "_").replace(/^mcp__/, "");
            const prefix = `mcp__${base}__`;
            const tools = allTools.filter((t) => String(t.name).startsWith(prefix)).map((t) => String(t.name).slice(prefix.length));
            if (!tools.length) return countDiscovery(undefined);
            // E1: surface the server's hint file (formats, required args, gotchas) on first describe
            let hint = "";
            try { hint = readFileSync(join(HINTS_DIR, `${base}.md`), "utf8").trim().slice(0, 800); } catch { /* no hint for this server */ }
            return countDiscovery(hint ? { name: `mcp__${base}`, tools, hint } : { name: `mcp__${base}`, tools });
          },
        };
        // P0.2 model pinning out-of-band: the runner knows the model identity
        // (ctx.model) while the script sandbox has no `process`/env — inject it
        // into ARGS so version-pinned evals record the truth, not "unknown".
        const piModel = (() => { try { return { model: (ctx as { model?: { id?: string; provider?: string } })?.model?.id, provider: (ctx as { model?: { provider?: string } })?.model?.provider }; } catch { return { model: undefined, provider: undefined }; } })();
        const sandbox = vm.createContext({
          tools: toolsShim,
          ...discoveryShims,
          ARGS: { ...args, _pi: { ...piModel, session: (() => { try { return (ctx as { sessionManager?: { getSessionId?: () => string } })?.sessionManager?.getSessionId?.(); } catch { return undefined; } })() } },
          // Row 1.4 taint-ON-WRITES: persistent task state is an agent-authored write
          // path — taint-checked BEFORE the write lands on disk. Writes to hints/,
          // rulings, promote.md, HANDOFF go through the tools shim above, gated by the
          // tainted-args check. Doctor's read-time persistent-state audit stays as
          // defense-in-depth.
          store: (k: string, v: unknown) => {
            if (runCtl.signal.aborted) throw new Error("saved script cancelled (aborted) — refusing state write");
            try { taint.assertCleanWrite(`store("${k}")`, JSON.stringify(k) + " " + JSON.stringify(v ?? "")); }
            catch (e) { securityLog("tainted-persistent-write", `store("${k}") ${(e as Error).message.slice(0, 120)}`); throw e; }
            if (v === undefined) delete state[k]; else state[k] = v;
            // cross-process + crash-safe write (vHarness 2026-12-30): lock, re-read the file,
            // apply only this key, atomic replace (tmp + rename).
            // shortcut: waits <=2s for the lock, then writes unlocked; upgrade if lost updates ever show up
            const lockPath = `${stateFile}.lock`;
            let lockFd: number | undefined;
            const deadline = Date.now() + 2000;
            while (lockFd === undefined) {
              try { lockFd = openSync(lockPath, "wx"); }
              catch {
                if (Date.now() > deadline) break;
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
              }
            }
            try {
              let disk: Record<string, unknown> = {};
              try { disk = JSON.parse(readFileSync(stateFile, "utf8")) ?? {}; } catch { /* first write */ }
              if (v === undefined) delete disk[k]; else disk[k] = v;
              const tmp = `${stateFile}.${process.pid}.${Date.now()}.tmp`;
              writeFileSync(tmp, JSON.stringify(disk));
              renameSync(tmp, stateFile);
            } finally {
              if (lockFd !== undefined) { try { closeSync(lockFd); unlinkSync(lockPath); } catch { /* best effort */ } }
            }
          },
          load: (k: string) => state[k],
          text: (v: unknown) => out.push(typeof v === "string" ? v : JSON.stringify(v)),
          console: { log: (...a: unknown[]) => logs.push(a.map(String).join(" ")) },
          image: () => { throw new Error("image() not supported in run_saved_script — use codemode for image returns"); },
        });
        // Item 39: verifier-on-verifier spawns a grading session (60-180s) —
        // scripts may extend the budget via `// @options: {"timeout_ms": N}`
        // (cap 600s; hard cap stays for runaway protection).
        const budget = scriptBudgetMs || 120_000;
        // vHarness (2026-12-30): the race must CANCEL, not just reject. vm's own timeout
        // option only stops sync code, so on budget/abort we abort runCtl: shims refuse
        // further tool calls / state writes, and the timer is cleared in finally.
        const stop = new Promise<never>((_, rej) => {
          const why = (m: string) => rej(new Error(m));
          budgetTimer = setTimeout(() => { why(`saved script timeout (${Math.round(budget / 1000)}s)`); runCtl.abort(); }, budget);
          if (runCtl.signal.aborted) why("saved script cancelled (aborted)");
          else runCtl.signal.addEventListener("abort", () => why("saved script cancelled (aborted)"), { once: true });
        });
        const result = await Promise.race([
          vm.runInContext(`(async () => {\n${src}\n})()`, sandbox, { timeout: budget }),
          stop,
        ]);
        const outputChars = JSON.stringify(result ?? "").length;
        try {
          appendFileSync(LEDGER, `${JSON.stringify({
            ts: new Date().toISOString(), runner: params.name,
            sessionId, // join key for code-mode-doctor billed-cost attribution
            scriptChars: src.length, childCalls, childChars, outputChars,
            keptOutChars: Math.max(childChars - outputChars, 0), isError: false,
            redactions,
            toolCallId: String(toolCallId ?? ""),
            manifest: manifestNote,
            securityEvents: securityEvents.length,
          })}\n`, { encoding: "utf8", mode: 0o600 });
        } catch { /* attribution never breaks the run */ }
        const body0 = [out.length ? out.join("\n") : null, JSON.stringify(result ?? null), logs.length ? `<console_output>${logs.join("\n")}</console_output>` : null]
          .filter(Boolean).join("\n");
        // leak check: injection signature or tainted text must not ride out in the return value
        const leaked = INJECTION_SIGNATURES.some((re) => re.test(body0)) || (taint.size() > 0 && tainted(body0));
        if (leaked) securityLog("signature-echo-in-output", body0.slice(0, 200));
        // manifest verification against the live tool list (dead entries + heuristic levels)
        let manifestVerify = "";
        if (manifest && enforceManifest) {
          const live = allTools.map((t) => String(t.name));
          const dead: string[] = [];
          let heuristic = false;
          for (const r of manifest) {
            if (r.exact && !live.includes(r.exact)) dead.push(r.exact);
            if (r.namespace) {
              const matches = live.filter((n) => namespaceCovers(r.namespace!, n));
              if (!matches.length) dead.push(r.namespace);
              if (r.level === "read") heuristic = true;
            }
          }
          manifestVerify = dead.length ? ` dead-entries: ${dead.join(",")}` : "";
          if (heuristic) manifestVerify += " (read-level is name-heuristic — prefer exact tools for critical paths)";
          manifestVerify = manifestVerify || " verified against live tool list";
        }
        const notes = [
          `manifest: ${manifestNote}${manifestVerify ? ` — ${manifestVerify}` : ""}`,
          contaminated.length ? `canary: ${contaminated.length} injection signature(s) seen in results, ${taint.size()} taint shingles armed` : null,
          securityEvents.length ? `security events: ${securityEvents.join(" | ")}` : null,
          redactions ? `${redactions} result(s) had secrets redacted` : null,
        ].filter(Boolean);
        const body = [body0.slice(0, 16_000), notes.length ? `<security_notes>${notes.join("; ")}</security_notes>` : null]
          .filter(Boolean).join("\n");
        return { content: [{ type: "text", text: body }], details: {} };
      } catch (e) {
        return { content: [{ type: "text", text: `saved script failed: ${String((e as Error).message ?? e).slice(0, 300)}` }], details: {}, isError: true };
      } finally {
        if (budgetTimer) clearTimeout(budgetTimer);
        signal?.removeEventListener("abort", onParentAbort);
      }
    },
  });
}
