// secret-guard — blocks tool access to user-level credential stores; asks for repo secrets.
// 2026-12-09 (user ruling): high-impact/destructive operations run ONLY when the user
// asked for them — attended sessions get a UI confirm prompt, unattended workers get
// denied and must escalate (ask the user/coordinator), never retry or work around.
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

// 2026-12-09: added secrets/ dirs + db_password (example-app.bg publish used
// event-bus/secrets/db_password.txt, which sailed through). Bare PASSWORD= in a
// command is NOT matched — passing env vars explicitly is the sanctioned R-004 pattern.
const SECRETISH = /(^|[\s"'=])(\.[^/\s]*\.env|\.[^/\s]*env\b)|(?<![\w.\\])\.env\b|\.pem\b|\.key\b|id_rsa|\.p12\b|\.pfx\b|\bsecrets\/|\bdb_password\b|\.htpasswd\b/; // 2026-12-06: lookbehind so `process.env` / `process\.env` in command text is not a secret-file read
// 2026-12-09 impact-guard: high-impact operations that must never run silently.
// Matched against bash command text / ctx_execute code. Escape hatch: IMPACT_GUARD_ALLOW=1.
const DESTRUCTIVE_KINDS: Array<[RegExp, string]> = [
  [/\brm\s+-[a-z]*r[a-z]*f/, "rm -rf"],
  [/\bgit\s+push\b[^;|&]*(--force|-f\b)/, "git push --force"],
  [/\bgit\s+(reset\s+--hard|clean\s+-[a-z]*f|checkout\s+--\s*\.|restore\s+\.)/, "destructive git (reset/clean/checkout/restore)"],
  [/\b(drop\s+(table|database)|truncate\s+table)\b/i, "DROP/TRUNCATE"],
  [/\bmigrate(fresh|:fresh|\s+reset)|\bdb\s+push\b|\bprisma\s+migrate\s+reset\b/i, "schema migration (destructive)"],
  [/\bdocker\s+(system\s+prune|compose\s+down[^;|&]*-v|r\s+(-f\s+)?\S|volume\s+rm|network\s+prune)\b/, "destructive docker"],
  [/\b(npm|pnpm|yarn)\s+publish\b/, "package publish"],
  [/\bpkill\b|\bkill\s+-9\b/, "kill -9/pkill"],
  [/\bchmod\s+-R\s+777\b/, "chmod -R 777"],
  [/\bcurl\b[^;|&]*\|\s*(ba)?sh\b/, "curl|sh"],
];

export default function secretGuard(pi: ExtensionAPI): void {
  pi.on("tool_call", async (event, ctx) => {
    const e = event as { toolName?: string; name?: string; input?: Record<string, unknown> };
    const name = e.toolName ?? e.name ?? "";
    if (!/^(read|bash|edit|write|grep|find|ls|ctx_execute|ctx_batch)$/.test(name)) return;
    const input = e.input ?? {};
    const targets: string[] = [];
    for (const k of ["path", "file_path", "command", "pattern", "code"]) {
      if (typeof input[k] === "string") targets.push(input[k] as string);
    }
    // 2026-12-09 (example-app.bg publish autopsy): --env-file(-if-exists)=<path> only
    // loads env into the child process — values never enter model context — yet the
    // literal ".env" text inside the flag matched SECRETISH, so the SANCTIONED
    // pattern (R-004: workers use --env-file-if-exists + explicit env vars) was
    // itself denied, every retry denied, and workers kept handing publish back to
    // the user. Strip the flag token before matching; a bare ".env" elsewhere
    // (cat .env, grep X .env) still denies.
    const envFileStrip = (s: string) => s.replace(/--env-file(-if-exists)?[= ]\S*/g, "");
    const joined = envFileStrip(targets.join(" ")).replace(/(^|\s)~/g, `$1${homedir()}`);

    if (BLOCK.some((p) => joined.includes(p))) {
      return { block: true, reason: "secret-guard: user-level credential store. Blocklist: extensions/secret-guard.ts" };
    }
    if (SECRETISH.test(joined)) {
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

    // ── impact-guard (2026-12-09): high-impact ops only when the user asked ──
    if (process.env.IMPACT_GUARD_ALLOW === "1") return;
    const cmdText = [input.command, input.code].filter((v): v is string => typeof v === "string").join("\n");
    if (!cmdText) return;
    const hit = DESTRUCTIVE_KINDS.find(([re]) => re.test(cmdText));
    if (!hit) return;
    const kind = hit[1];
    const impactDetail = `${name}:${cmdText.slice(0, 200)}`;
    const impactSid = (() => { try { return (ctx as { sessionManager?: { getSessionId?: () => string } })?.sessionManager?.getSessionId?.() ?? ""; } catch { return ""; } })();
    if (impactSid && hasDecision(impactSid, "impact-allow", impactDetail)) return; // user approved this exact command earlier this session
    const fromScript2 = !!(event as { parentToolCallId?: string }).parentToolCallId;
    if (fromScript2 || unattendedDetected()) {
      // Nobody to click a prompt: deny and force escalation, per the user ruling.
      // Denials are counted so repeat offenders get a steer, not another error row.
      const sid3 = impactSid;
      const n3 = (denialCounts.get(`impact:${sid3}`) ?? 0) + 1;
      denialCounts.set(`impact:${sid3}`, n3);
      const reason =
        `impact-guard: denied — "${kind}" is a high-impact operation and you were not told to run it. STOP. Ask the user (or the coordinator, via an orchestration question) to approve it, citing this exact command. Do not retry, split it into smaller commands, or work around the guard. If the user's task text explicitly asked for this operation, say so and wait for approval.` +
        (n3 >= 2 ? ` This is denial #${n3} in this session.` : "");
      if (n3 >= 2) {
        bindSteerSender(pi);
        deliverSteer(sid3, "secret-guard",
          `GUARD STEER (impact-guard): high-impact operation "${kind}" denied ${n3} times. Do NOT retry. Ask the user/coordinator for explicit approval of the exact command, or drop it from the plan and continue the rest of the task.`,
        );
      }
      return { block: true, reason };
    }
    // Attended interactive session: prompt the user.
    const okImpact = await ctx.ui.confirm(
      "High-impact operation",
      `${name} would run: ${kind}. Only allow if you asked for it. Allow?`,
    );
    if (impactSid) recordDecision(impactSid, okImpact === true ? "impact-allow" : "impact-deny", impactDetail);
    if (okImpact !== true) return { block: true, reason: `impact-guard: denied — ${kind} (user did not approve)` };
  });
}

function unattendedDetected(): boolean {
  return !!(process.env.ORCA_PANE_KEY || process.env.ORCA_TERMINAL_HANDLE || process.env.ORCA_DISPATCH_ID);
}
