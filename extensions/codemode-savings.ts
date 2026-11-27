// codemode-savings — measures what each codemode script keeps OUT of the model's context.
// Logs one row per top-level codemode call: script input chars, child tool-call result
// chars (the payloads that would have entered context as discrete tool calls), and the
// script's own output chars. Rows go to ~/.pi/codemode-savings/savings.jsonl.
// Observability only: never blocks, never notifies, never throws.
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ledgerDir = join(homedir(), ".pi", "codemode-savings");
const ledgerPath = join(ledgerDir, "savings.jsonl");

export default function codemodeSavings(pi: ExtensionAPI): void {
  // Per-session state: top-level codemode calls and their child-call char totals.
  const scripts = new Map<string, { scriptChars: number; childChars: number; childCalls: number }>();

  const safeAppend = (row: Record<string, unknown>) => {
    try {
      mkdirSync(ledgerDir, { recursive: true, mode: 0o700 });
      appendFileSync(ledgerPath, `${JSON.stringify(row)}\n`, { encoding: "utf8", mode: 0o600 });
    } catch {
      // attribution must never break the tool pipeline
    }
  };

  pi.on("tool_call", async (event) => {
    try {
      const e = event as { toolName?: string; name?: string; toolCallId?: string; id?: string; input?: unknown };
      const name = e.toolName ?? e.name;
      if (name !== "codemode") return;
      const id = e.toolCallId ?? e.id;
      if (id) scripts.set(String(id), { scriptChars: JSON.stringify(e.input ?? {}).length, childChars: 0, childCalls: 0 });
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
        scriptChars: s.scriptChars,
        childCalls: s.childCalls,
        childChars: s.childChars,
        outputChars,
        keptOutChars,
        tokensEst: Math.round(keptOutChars / 4),
        isError: !!e.isError,
      });
    } catch { /* never block */ }
  });
}
