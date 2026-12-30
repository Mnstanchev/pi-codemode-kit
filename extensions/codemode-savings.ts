// codemode-savings v2 — measures what each codemode script keeps OUT of the model's
// context AND records the join keys (sessionId, toolCallId, scriptHash) that let
// `code-mode-doctor` attribute billed cost, cache traffic, and model identity per call.
// v2 adds: sessionId (cost/cache join), toolCallId (exact usage attribution),
// scriptHash (dedup / auto-promotion telemetry), model (per-model script fitness).
// Observability only: never blocks, never notifies, never throws.
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { appendSavingsRow, classifyError } from "./ledger-writer.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ledgerDir = join(homedir(), ".pi", "codemode-savings");
const ledgerPath = join(ledgerDir, "savings.jsonl");

/** Normalized script hash: whitespace + comment insensitive, so the same logic
 *  re-authored with different formatting still dedups. */
function scriptHash(src: unknown): string | undefined {
  try {
    const s = typeof src === "string" ? src : JSON.stringify(src ?? "");
    const norm = s
      .replace(/\/\/[^\n]*/g, "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\s+/g, " ")
      .trim();
    return createHash("sha256").update(norm).digest("hex").slice(0, 12);
  } catch {
    return undefined;
  }
}

export default function codemodeSavings(pi: ExtensionAPI): void {
  type Pending = {
    scriptChars: number;
    childChars: number;
    childCalls: number;
    sessionId?: string;
    toolCallId?: string;
    hash?: string;
    startedAt?: number;
  };
  const scripts = new Map<string, Pending>();

  const safeAppend = appendSavingsRow;

  pi.on("tool_call", async (event, ctx) => {
    try {
      const e = event as { toolName?: string; name?: string; toolCallId?: string; id?: string; input?: { code?: string } | unknown };
      const name = e.toolName ?? e.name;
      if (name !== "codemode") return;
      const id = e.toolCallId ?? e.id;
      if (!id) return;
      const input = (e.input ?? {}) as { code?: string };
      scripts.set(String(id), {
        scriptChars: JSON.stringify(e.input ?? {}).length,
        childChars: 0,
        childCalls: 0,
        sessionId: (() => {
          try { return (ctx as { sessionManager?: { getSessionId?: () => string } })?.sessionManager?.getSessionId?.(); } catch { return undefined; }
        })(),
        toolCallId: String(id),
        startedAt: Date.now(),
        hash: scriptHash(input.code ?? e.input),
      });
    } catch { /* never block */ }
  });

  pi.on("tool_result", async (event) => {
    try {
      const e = event as { toolName?: string; toolCallId?: string; parentToolCallId?: string; content?: unknown; isError?: boolean };
      // Child call made from inside a codemode script: count its full result payload.
      if (e.parentToolCallId) {
        const s = scripts.get(String(e.parentToolCallId));
        if (s) { s.childCalls += 1; s.childChars += JSON.stringify(e.content ?? "").length; }
        return;
      }
      // Top-level codemode result: finalize the row.
      const name = e.toolName;
      if (name !== "codemode") return;
      const id = String(e.toolCallId ?? "");
    const s = scripts.get(id);
      scripts.delete(id);
      if (!s) return;
      const outputChars = JSON.stringify(e.content ?? "").length;
      const keptOutChars = Math.max(s.childChars - outputChars, 0);
      safeAppend({
        ts: new Date().toISOString(),
        wallMs: s.startedAt ? Date.now() - s.startedAt : undefined,
        scriptChars: s.scriptChars,
        childCalls: s.childCalls,
        childChars: s.childChars,
        outputChars,
        keptOutChars,
        tokensEst: Math.round(keptOutChars / 4),
        isError: !!e.isError,
        ...(e.isError ? { errorClass: classifyError(JSON.stringify(e.content ?? "").slice(0, 500)) } : {}),
        sessionId: s.sessionId,
        toolCallId: s.toolCallId,
        scriptHash: s.hash,
      });
    } catch { /* never block */ }
  });
}
