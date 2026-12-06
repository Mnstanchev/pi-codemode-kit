// secret-guard — blocks tool access to user-level credential stores; asks for repo secrets.
// Discovered by edge-testing the Code Mode sandbox: pi scripts have no fs/network of their
// own, but they wield the session's tools — so auth.json, publisher keys and .ssh are one
// tools.read() away. This puts the boundary back.
// Tier 1 (block): user-level credential stores, always.
// Tier 2 (ask): repo-level secrets (.env, *.pem, *.key) — user confirms in the UI.
import { homedir } from "node:os";
import { recordDecision, hasDecision, verifyChain } from "./decision-store.ts";
import { bindSteerSender, deliverSteer } from "./steer.ts";

// 2026-11-29 ruling (mt2-wh-chain autopsy): 17 identical denials in one worker
// session — the deny text reaches the model but it kept retrying .env reads.
// Track denials per session; from the 2nd on, additionally steer the model so
// the lesson is delivered as an instruction, not just another error row.
const denialCounts = new Map<string, number>();
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const BLOCK = [
  `${homedir()}/.pi/agent/auth.json`,
  `${homedir()}/.pi/agent/mcp-auth.json`,
  `${homedir()}/.config/play-console/`,
  `${homedir()}/.ssh/`,
  `${homedir()}/.aws/`,
  `${homedir()}/.gnupg/`,
  `${homedir()}/.kube/config`,
  `${homedir()}/.netrc`,
];

const SECRETISH = /(^|[\s"'=])(\.[^/\s]*\.env|\.[^/\s]*env\b)|(?<![\w.\\])\.env\b|\.pem\b|\.key\b|id_rsa|\.p12\b|\.pfx\b/; // 2026-12-06: lookbehind so `process.env` / `process\.env` in command text is not a secret-file read

export default function secretGuard(pi: ExtensionAPI): void {
  pi.on("tool_call", async (event, ctx) => {
    const e = event as { toolName?: string; name?: string; input?: Record<string, unknown> };
    const name = e.toolName ?? e.name ?? "";
    if (!/^(read|bash|edit|write|grep|find|ls)$/.test(name)) return;
    const input = e.input ?? {};
    const targets: string[] = [];
    for (const k of ["path", "file_path", "command", "pattern"]) {
      if (typeof input[k] === "string") targets.push(input[k] as string);
    }
    const joined = targets.join(" ").replace(/(^|\s)~/g, `$1${homedir()}`);

    if (BLOCK.some((p) => joined.includes(p))) {
      return { block: true, reason: "secret-guard: user-level credential store. Blocklist: extensions/secret-guard.ts" };
    }
    if (SECRETISH.test(targets.join(" "))) {
      // scripts run without a human present: ctx.ui.confirm can auto-accept in
      // non-interactive contexts (fail-open). From a script, deny outright;
      // only interactive direct calls may prompt.
      const fromScript = !!(event as { parentToolCallId?: string }).parentToolCallId;
      // Unattended Orca sessions (workers and coordinators): an interactive
      // prompt deadlocks — nobody is there to click it. Auto-deny with the
      // sanctioned pattern; the deny reason reaches the model as a tool result.
      const unattended = !!(
        process.env.ORCA_PANE_KEY ||
        process.env.ORCA_TERMINAL_HANDLE ||
        process.env.ORCA_DISPATCH_ID
      );
      if (fromScript || unattended) {
        const sid2 = (() => { try { return (ctx as { sessionManager?: { getSessionId?: () => string } })?.sessionManager?.getSessionId?.() ?? ""; } catch { return ""; } })();
        const n = (denialCounts.get(sid2) ?? 0) + 1;
        denialCounts.set(sid2, n);
        const reason =
          "secret-guard: denied — repo secret files (.env/.pem/.key) are not readable in unattended sessions. Sanctioned pattern: the test suites use --env-file-if-exists=.env and tolerate a missing .env; for live-stack runs generate your own .env via event-bus/scripts/dev-setup.sh with COMPOSE_PROJECT=<isolated-name> on the Staging docker context, with test env vars passed explicitly on the command line. Never read the live stack's .env." +
          (n >= 2 ? ` This is denial #${n} in this session. STOP attempting secret-file reads; switch to the sanctioned pattern immediately.` : "");
        if (n >= 2 && unattended) {
          // 2026-12-06: event ctx has no sendUserMessage — deliver via steer.ts
          bindSteerSender(pi);
          deliverSteer(sid2, "secret-guard",
            `GUARD STEER (secret-guard): you have now attempted a secret-file read ${n} times and every attempt is denied. Do NOT try .env/.pem/.key again. Use --env-file-if-exists=.env for test suites, or pass test env vars explicitly on the command line. Continue the task without secret reads.`,
          );
        }
        return { block: true, reason };
      }
      // compaction-proofing: a decision made once in this session is durable
      // (hash-chained on disk) — never trust only what survives in model context.
      const detail = `${name}:${joined.slice(0, 200)}`;
      const sid = (() => { try { return (ctx as { sessionManager?: { getSessionId?: () => string } })?.sessionManager?.getSessionId?.() ?? ""; } catch { return ""; } })();
      if (sid && hasDecision(sid, "secret-allow", detail)) {
        return; // durably approved earlier in this session — survives compaction
      }
      const ok = await ctx.ui.confirm(
        "Secret file access",
        `${name} would touch a secret-ish file (.env/.pem/.key). Allow?`,
      );
      // fail-closed: in non-interactive contexts confirm may resolve with an
      // ambiguous truthy value — only an explicit true allows.
      if (sid) recordDecision(sid, ok === true ? "secret-allow" : "secret-deny", detail);
      if (ok !== true) return { block: true, reason: "secret-guard: denied (not an explicit interactive Yes)" };
    }
  });
}
