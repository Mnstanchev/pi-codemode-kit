/**
 * AGENTS.md hard gate — mechanical enforcement of the session discovery
 * protocol. Blocks `bash` and `read` until this session has called
 * `ctx_resume` and `ctx_search` at least once, so the reflex path
 * (grep/read first) is impossible instead of merely forbidden.
 *
 * All context-mode tools (`ctx_*`) are always allowed: they are the
 * mandated path and they index their output for later search.
 *
 * Escape hatch: `/gate` shows state, `/gate off` bypasses for this
 * session only (visible notification, never silent).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const GATED = new Set(["bash", "read"]);
const REQUIRED = ["ctx_resume", "ctx_search"] as const;

// vHarness (2026-12-30): keep gate state on globalThis so an in-process extension reload
// does not re-close an already-satisfied session (a fresh process still starts closed).
// __piGateBypassed is shared with grounding-guard.ts so `/gate off` relaxes both gates.
type GateGlobals = { __piGateBypassed?: Set<string>; __piGateSatisfied?: Map<string, Set<string>> };
const gg = globalThis as GateGlobals;
/** sessionId -> gate tools already called this session */
const satisfied = gg.__piGateSatisfied ?? (gg.__piGateSatisfied = new Map<string, Set<string>>());
const bypassed = gg.__piGateBypassed ?? (gg.__piGateBypassed = new Set<string>());

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event, ctx) => {
    const sid = ctx.sessionManager.getSessionId();

    // Record gate progress (ctx tools pass through; the set tracks them).
    let done = satisfied.get(sid);
    if (!done) {
      done = new Set();
      satisfied.set(sid, done);
    }
    if ((REQUIRED as readonly string[]).includes(event.toolName)) done.add(event.toolName);

    // One-call gate: run_saved_script("session-start") opens it up front (its own nested
    // bash/ctx calls need the gate open) and the tool_result handler below REVOKES it if
    // the ritual failed — a failed session-start must not leave the gate open.
    if (event.toolName === "run_saved_script") {
      const a = (event as { input?: { name?: string } }).input;
      if (a?.name === "session-start") { done.add("ctx_resume"); done.add("ctx_search"); }
    }

    if (bypassed.has(sid) || !GATED.has(event.toolName)) return;
    if (REQUIRED.every((t) => done!.has(t))) return;

    const missing = REQUIRED.filter((t) => !done!.has(t));
    const fromScript = !!(event as { parentToolCallId?: string }).parentToolCallId;
            return {
      block: true,
      reason:
        `AGENTS.md hard gate: your FIRST tool call must be \`run_saved_script(name="session-start", args={"queries":["<the user's task>"]})\` — it runs ctx_resume + ctx_search + the graph project check in one codemode round trip and opens the gate. ` +
        "Grep/bash/read are a fallback only after ctx_search and the codebase-memory graph returned nothing useful." +
        (fromScript ? " (from a codemode script: this block is a catchable Error; wrap gated calls in try/catch or run the ctx ritual first)" : ""),
    
    };
  });

  pi.on("tool_result", (event, ctx) => {
    if (event.toolName !== "run_saved_script" || !(event as { isError?: boolean }).isError) return;
    if ((event as { input?: { name?: string } }).input?.name !== "session-start") return;
    const done = satisfied.get(ctx.sessionManager.getSessionId());
    done?.delete("ctx_resume"); done?.delete("ctx_search");
  });

  pi.registerCommand("gate", {
    description: "Show or toggle the AGENTS.md discovery gate (/gate, /gate off, /gate on)",
    handler: async (args, ctx) => {
      const sid = ctx.sessionManager.getSessionId();
      const arg = args.trim().toLowerCase();
      if (arg === "off") {
        bypassed.add(sid);
        ctx.ui.notify("Discovery gate OFF for this session.", "warning");
        return;
      }
      if (arg === "on") bypassed.delete(sid);
      const done = satisfied.get(sid);
      const missing = REQUIRED.filter((t) => !done?.has(t));
      const state = bypassed.has(sid)
        ? "BYPASSED for this session"
        : missing.length === 0
          ? "satisfied"
          : `waiting on ${missing.join(", ")}`;
      ctx.ui.notify(`Discovery gate: ${state}`, bypassed.has(sid) ? "warning" : "info");
    },
  });
}
