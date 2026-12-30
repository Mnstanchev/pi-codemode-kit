/**
 * grounding-guard — mechanical anti-hallucination for codebase discovery, so even
 * flash-tier models cannot answer from imagination.
 *
 *  1. GRAPH-FIRST (tool_call): grep/find/cat/read of CODE is blocked until the session
 *     made one codebase-memory graph call. Skipped when the graph tools are not active
 *     (workers/subagents without MCP), for nested codemode calls, and after `/gate off`.
 *  2. CITATION CHECK (agent_before_settle): every file path (+ :line) in the final
 *     assistant message must exist on disk. Missing ones send the model back ONCE per
 *     distinct set (max `grounding.citationRetries`, default 2) with the exact list — retract or re-verify.
 *
 * Pure logic lives in lib/grounding.mjs (unit-tested, shared with bin/discovery-eval.js).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { recordDecision } from "./decision-store.ts";
import { checkCitations, discoveryBlock, isGraphCall } from "./lib/grounding.mjs";

type St = { graph: boolean; lastText: string; retries: number; seen: Set<string> };
// vHarness (2026-12-30): survive an in-process extension reload (same globalThis contract as the gate)
const gg = globalThis as { __piGroundingStates?: Map<string, St> };
const states = gg.__piGroundingStates ?? (gg.__piGroundingStates = new Map<string, St>());
// R-018 values live in CONFIG-harness.json `grounding` (config-as-data); defaults if unreadable.
let cfg = { graphFirst: true, citationRetries: 2 };
let cfgAt = 0;
function conf() {
  if (Date.now() - cfgAt > 30_000) {
    cfgAt = Date.now();
    try {
      const g = JSON.parse(readFileSync(join(homedir(), ".pi", "agent", "CONFIG-harness.json"), "utf8")).grounding ?? {};
      cfg = { graphFirst: g.graphFirst !== false, citationRetries: Number.isInteger(g.citationRetries) ? g.citationRetries : 2 };
    } catch { /* keep last good values */ }
  }
  // PI_GROUNDING_GRAPHFIRST=0 is the per-process ablation switch (bin/discovery-eval.js --graph-first off);
  // it never touches the shared config, so concurrent sessions are unaffected.
  return process.env.PI_GROUNDING_GRAPHFIRST === "0" ? { ...cfg, graphFirst: false } : cfg;
}

const sidOf = (ctx: { sessionManager?: { getSessionId?: () => string } }) => {
  try { return ctx.sessionManager?.getSessionId?.() ?? ""; } catch { return ""; }
};
const st = (sid: string): St => {
  let s = states.get(sid);
  if (!s) { s = { graph: false, lastText: "", retries: 0, seen: new Set() }; states.set(sid, s); }
  return s;
};
const log = (sid: string, kind: string, msg: string) => { try { recordDecision(sid, kind, msg.slice(0, 200)); } catch { /* never block */ } };

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", (event, ctx) => {
    const sid = sidOf(ctx);
    const s = st(sid);
    const input = (event as { input?: Record<string, unknown> }).input;
    if (isGraphCall(event.toolName, input)) { s.graph = true; return; }
    if (!conf().graphFirst || s.graph || (event as { parentToolCallId?: string }).parentToolCallId) return;
    if ((globalThis as { __piGateBypassed?: Set<string> }).__piGateBypassed?.has(sid)) return;
    let graphActive = false;
    try { graphActive = pi.getActiveTools().some((t) => isGraphCall(t, {})); } catch { /* unknown → do not enforce */ }
    if (!graphActive) return;
    const reason = discoveryBlock(event.toolName, input);
    if (!reason) return;
    log(sid, "graph-first-block", `cwd=${ctx.cwd} ${event.toolName}: ${JSON.stringify(input).slice(0, 100)}`);
    return { block: true, reason };
  });

  pi.on("message_end", (event, ctx) => {
    const m = (event as { message?: { role?: string; content?: unknown } }).message;
    if (m?.role !== "assistant") return;
    const parts = Array.isArray(m.content) ? m.content : [];
    const text = parts.map((p: { type?: string; text?: string }) => (p?.type === "text" ? p.text ?? "" : "")).join("\n");
    if (text.trim()) st(sidOf(ctx)).lastText = text;
  });

  pi.on("agent_before_settle", (event, ctx) => {
    const sid = sidOf(ctx);
    const s = st(sid);
    const text = s.lastText;
    s.lastText = ""; // each answer is judged once
    if (!text || s.retries >= conf().citationRetries) return;
    const { missing } = checkCitations(text, { cwd: ctx.cwd });
    if (!missing.length) return;
    const fp = missing.map((m) => m.raw).sort().join("|");
    if (s.seen.has(fp)) return;
    s.seen.add(fp);
    s.retries++;
    log(sid, "citation-check", fp);
    const list = missing.map((m) => `- ${m.raw} (${m.why})`).join("\n");
    return {
      entries: [...event.entries, {
        type: "custom_message",
        customType: "grounding-check",
        display: true,
        content:
          "GROUNDING CHECK (automatic): your last answer cited paths that do not check out on disk:\n" + list +
          "\nFor each: verify it with a graph/search tool and correct it, or retract it and say it is unverified. " +
          "(Ignore only if it is a file you are proposing to create — say so explicitly.) Then restate the answer.",
      }],
      continue: true,
    };
  });
}
