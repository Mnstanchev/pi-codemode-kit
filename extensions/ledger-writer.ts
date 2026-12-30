// One shared writer for savings.jsonl (PLAN-self-calibrating.md v2.2): every
// extension that audits model behavior appends through appendSavingsRow() so
// the ledger has exactly one serialization/mode owner. 0600, append-only,
// never throws — observability must not break the tool pipeline.
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ledgerDir = join(homedir(), ".pi", "codemode-savings");
const ledgerPath = join(ledgerDir, "savings.jsonl");

// Coarse error taxonomy so the doctor can show the top failing class, not just a count.
export function classifyError(err: unknown): string {
  const s = String((err as any)?.message ?? err ?? "").toLowerCase();
  if (/timeout|timed out|etimedout/.test(s)) return "timeout";
  if (/denied|forbidden|permission|eacces/.test(s)) return "denied";
  if (/syntax|unexpected token|parse/.test(s)) return "syntax";
  if (/not found|enoent/.test(s)) return "not-found";
  if (/assert|expect/.test(s)) return "assertion";
  return "other";
}

export function appendSavingsRow(row: Record<string, unknown>): void {
  try {
    mkdirSync(ledgerDir, { recursive: true, mode: 0o700 });
    appendFileSync(ledgerPath, `${JSON.stringify({ ...row, ts: row.ts ?? new Date().toISOString() })}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    // attribution must never break the tool pipeline
  }
}

// pi loads every file in extensions/ — this shared module must still present a
// valid no-op factory (P0 lesson: a bare export file breaks ALL headless runs).
export default function ledgerWriter(): void {}
