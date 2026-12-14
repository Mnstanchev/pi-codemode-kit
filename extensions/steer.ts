// Steering delivery (2026-12-06 fix): the tool_call/event ctx does NOT expose
// sendUserMessage (typeof === "undefined" — probe evidence /tmp/steer-probe.log),
// so the old `ctx.sendUserMessage?.(...)` calls silently no-op'd: 983 steers
// were recorded in the decision store while ZERO were ever delivered. The
// ExtensionAPI `pi` object DOES expose it and delivery persists (probe marker
// landed as a user message). Bind once at registration; coalesce same-kind
// floods; failures are loud (steer-errors.log), never silent.
import { appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { recordDecision } from "./decision-store.ts";

type Sender = (msg: string, opts?: unknown) => void;
let sender: Sender | undefined;
const lastSent = new Map<string, number>();
const COALESCE_MS = 600_000; // 10 min per kind — 60s made a stuck streak re-steer every minute
const MAX_STEERS_PER_HOUR = 6; // flood cap per session for ordinary steers
// 2026-12-14: 981 of 1010 steer-errors were RATE-CAPPED, mostly ladder/identical-call steers
// starving ctx-budget and handoff steers. Critical kinds get their own lane.
const CRITICAL = /^(handoff|churn|guard-checkpoint|guard-steer-ctx-budget|budget)/;
const sentTimes = new Map<string, number[]>();

export function bindSteerSender(pi: unknown): void {
  // Sticky: first valid binding wins. Every extension calls this with the same
  // ExtensionAPI instance, so any later ctx-like object cannot clobber it
  // (caught live: a test passed a ctx-shaped pi whose sendUserMessage threw).
  if (sender) return;
  const p = pi as Record<string, unknown>;
  if (typeof p.sendUserMessage === "function") sender = p.sendUserMessage as Sender;
}

function logError(line: string): void {
  try { appendFileSync(join(homedir(), ".pi", "agent", "steer-errors.log"), `${new Date().toISOString()} ${line}\n`); } catch { /* must never throw */ }
}

export function deliverSteer(sessionId: string, kind: string, msg: string): boolean {
  const now = Date.now();
  const lane = CRITICAL.test(kind) ? `${sessionId}#critical` : sessionId;
  const times = (sentTimes.get(lane) ?? []).filter((t) => now - t < 3_600_000);
  if (times.length >= MAX_STEERS_PER_HOUR) { logError(`RATE-CAPPED sid=${sessionId} kind=${kind}`); return false; }
  if (now - (lastSent.get(kind) ?? 0) < COALESCE_MS) return false; // coalesce same-kind floods
  lastSent.set(kind, now);
  times.push(now); sentTimes.set(lane, times);
  try { recordDecision(sessionId, "guard-steer", msg.slice(0, 200)); } catch { /* decision store must never block the steer */ }
  if (!sender) { logError(`NO-SENDER kind=${kind} sid=${sessionId}`); return false; }
  try { sender(msg, { deliverAs: "steer" }); return true; }
  catch (err) { logError(`THREW kind=${kind} sid=${sessionId}: ${String(err)}`); return false; }
}

// pi discovers every file in extensions/ and requires a factory — this module
// is a library, not an extension; the no-op default satisfies the loader.
export default function steerLibrary(): void {}
