// saved-runner — Coral-style custom tools for our saved-script library.
// Recurring bulk work becomes ONE tool call with params: no script authoring tokens,
// no transcript noise (nested calls via ctx.executeTool stay out of the transcript).
// Scripts live in ~/.pi/agent/skills/code-mode-saved/scripts/*.js — first-party, vetted,
// fix-in-place (the SKILL.md rule). They run in a node:vm isolate whose ONLY globals are
// the shims built here (tools/store/load/ARGS/text/console) — no require, no fs, no network.
// Note honestly: node:vm is a convenience boundary for first-party code, not a security
// boundary against hostile code — same trust model as the saved scripts themselves.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SCRIPTS_DIR = join(homedir(), ".pi", "agent", "skills", "code-mode-saved", "scripts");
const STATE_DIR = join(homedir(), ".pi", "codemode-savings");
const LEDGER = join(STATE_DIR, "savings.jsonl");

function listScripts(): { name: string; description: string }[] {
  if (!existsSync(SCRIPTS_DIR)) return [];
  return readdirSync(SCRIPTS_DIR)
    .filter((f) => f.endsWith(".js"))
    .map((f) => {
      const src = readFileSync(join(SCRIPTS_DIR, f), "utf8");
      const m = src.match(/@description\s+(.*)/);
      return { name: f.replace(/\.js$/, ""), description: (m?.[1] ?? "").trim() };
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
        // strip the codemode @options line — the runner manages its own budget
        let src = readFileSync(file, "utf8").replace(/^\/\/\s*@options:.*\n/m, "");
        // typed params: "// @param name (required|optional): description"
        const paramRe = /^\/\/\s*@param\s+([\w]+)\s+\((required|optional)\)\s*:\s*(.+)$/gm;
        const declParams: { name: string; req: boolean; desc: string }[] = [];
        let pm: RegExpExecArray | null;
        while ((pm = paramRe.exec(src)) !== null) declParams.push({ name: pm[1], req: pm[2] === "required", desc: pm[3] });
        if (declParams.length) {
          const args = (params.args ?? {}) as Record<string, unknown>;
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

        let childCalls = 0, childChars = 0;
        const countDiscovery = (v: unknown) => { childCalls += 1; childChars += JSON.stringify(v ?? "").length; return v; };
        const out: string[] = [];
        const logs: string[] = [];
        const toolsShim = new Proxy({}, {
          get: (_t, toolName: string) => async (args: unknown) => {
            childCalls += 1;
            const res = await ctx.executeTool(toolName, args, { signal });
            // executeTool wraps: {toolCall, result: {content, structuredContent, isError}, isError, durationMs}
            const inner = (res as { result?: { content?: unknown; structuredContent?: unknown; isError?: boolean } })?.result ?? res;
            childChars += JSON.stringify(inner?.content ?? "").length;
            if (res?.isError || inner?.isError) {
              const msg = (Array.isArray(inner?.content) ? inner.content : [])
                .map((c: { text?: string }) => c.text ?? "").join(" ");
              throw new Error(msg.slice(0, 200) || "tool call failed");
            }
            if (inner?.structuredContent !== undefined && inner?.structuredContent !== null) return inner.structuredContent;
            const c = inner?.content;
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
            return countDiscovery(tools.length ? { name: `mcp__${base}`, tools } : undefined);
          },
        };
        const sandbox = vm.createContext({
          tools: toolsShim,
          ...discoveryShims,
          ARGS: params.args ?? {},
          store: (k: string, v: unknown) => { if (v === undefined) delete state[k]; else state[k] = v; writeFileSync(stateFile, JSON.stringify(state)); },
          load: (k: string) => state[k],
          text: (v: unknown) => out.push(typeof v === "string" ? v : JSON.stringify(v)),
          console: { log: (...a: unknown[]) => logs.push(a.map(String).join(" ")) },
          image: () => { throw new Error("image() not supported in run_saved_script — use codemode for image returns"); },
        });
        const result = await Promise.race([
          vm.runInContext(`(async () => {\n${src}\n})()`, sandbox, { timeout: 120_000 }),
          new Promise((_, rej) => setTimeout(() => rej(new Error("saved script timeout (120s)")), 120_000)),
        ]);
        const outputChars = JSON.stringify(result ?? "").length;
        try {
          appendFileSync(LEDGER, `${JSON.stringify({
            ts: new Date().toISOString(), runner: params.name,
            scriptChars: src.length, childCalls, childChars, outputChars,
            keptOutChars: Math.max(childChars - outputChars, 0), isError: false,
          })}\n`, { encoding: "utf8", mode: 0o600 });
        } catch { /* attribution never breaks the run */ }
        const body = [out.length ? out.join("\n") : null, JSON.stringify(result ?? null), logs.length ? `<console_output>${logs.join("\n")}</console_output>` : null]
          .filter(Boolean).join("\n");
        return { content: [{ type: "text", text: body.slice(0, 16_000) }], details: {} };
      } catch (e) {
        return { content: [{ type: "text", text: `saved script failed: ${String((e as Error).message ?? e).slice(0, 300)}` }], details: {}, isError: true };
      }
    },
  });
}
