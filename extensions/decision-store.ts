// decision-store — durable, tamper-evident record of permission decisions per session.
// Why it exists: compaction laundering (Nov 2026 research). In-context approvals vanish
// when context is compacted; in-memory extension state can't be verified against anything.
// Every permission decision (secret-guard allow/deny, manifest approval) is appended here,
// hash-chained, so guards can re-verify a decision from durable state instead of trusting
// whatever survives in the model's context. Compaction cannot rewrite these files.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const DIR = join(homedir(), ".pi", "codemode-savings", "decisions");

interface Record_ {
  ts: string;
  sessionId: string;
  kind: string;
  detail: string;
  prev?: string;
  hash?: string;
}

function fileFor(sessionId: string): string {
  return join(DIR, `${sessionId.replace(/[^a-zA-Z0-9_-]/g, "_")}.jsonl`);
}

function lastHash(path: string): string | undefined {
  try {
    const lines = readFileSync(path, "utf8").trim().split("\n").filter(Boolean);
    if (!lines.length) return undefined;
    const last = JSON.parse(lines[lines.length - 1]) as Record_;
    return last.hash;
  } catch {
    return undefined;
  }
}

export function recordDecision(sessionId: string, kind: string, detail: string): void {
  try {
    if (!sessionId) return;
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    const path = fileFor(sessionId);
    const rec: Record_ = { ts: new Date().toISOString(), sessionId, kind, detail };
    const prev = existsSync(path) ? lastHash(path) : undefined;
    if (prev) rec.prev = prev;
    rec.hash = createHash("sha256").update(JSON.stringify({ ts: rec.ts, sessionId, kind, detail, prev })).digest("hex").slice(0, 16);
    appendFileSync(path, `${JSON.stringify(rec)}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    // never break the tool pipeline on bookkeeping failure
  }
}

/** Has this exact decision been durably recorded for this session? */
export function hasDecision(sessionId: string, kind: string, detail: string): boolean {
  try {
    const path = fileFor(sessionId);
    if (!existsSync(path)) return false;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as Record_;
        if (r.kind === kind && r.detail === detail) return true;
      } catch { /* skip corrupt line */ }
    }
  } catch { /* fall through */ }
  return false;
}

/** Verify the hash chain of a session's decision file (tamper check). */
export function verifyChain(sessionId: string): { ok: boolean; records: number; brokenAt?: number } {
  const path = fileFor(sessionId);
  if (!existsSync(path)) return { ok: true, records: 0 };
  let prev: string | undefined;
  let i = 0;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as Record_;
      const expect = createHash("sha256").update(JSON.stringify({ ts: r.ts, sessionId: r.sessionId, kind: r.kind, detail: r.detail, prev: r.prev })).digest("hex").slice(0, 16);
      if (r.prev !== prev || r.hash !== expect) return { ok: false, records: i, brokenAt: i };
      prev = r.hash;
      i++;
    } catch {
      return { ok: false, records: i, brokenAt: i };
    }
  }
  return { ok: true, records: i };
}

export function sessionDir(): string {
  return DIR;
}

// pi loads every file in extensions/ and expects a default init function.
export default function decisionStore(_pi: unknown): void {
  // pure library — state lives in the exported functions; nothing to register
}
