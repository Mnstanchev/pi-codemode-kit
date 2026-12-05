// orca-dashboard-status.ts — one line in the pi status strip ("the island"):
// workspace · worktrees · today's live cost · what the discipline saved.
// Data: openrouter usage ledger (today's rows by cwd), savings ledger (kept-out
// all-time), orca terminal list for worktree/branch names. Refreshes at most
// every 60s; the ledger parse is O(today's rows), tiny.
// Deploy: copied by install.sh; takes effect on /reload.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, basename, resolve } from "node:path";

const LEDGER = join(homedir(), ".pi", "openrouter-workspace-cost", "usage.jsonl");
const SAVINGS = join(homedir(), ".pi", "codemode-savings", "savings.jsonl");
const REFRESH_MS = 60_000;
let cache: { at: number; text: string } | null = null;
let inflight: Promise<string> | null = null;

function todayRows(): Array<{ cwd?: string; costUsd: number; tokens?: { cacheRead?: number; input?: number; output?: number }; model?: string }> {
  if (!existsSync(LEDGER)) return [];
  const today = new Date().toISOString().slice(0, 10);
  const out: Array<Record<string, unknown>> = [];
  try {
    const raw = readFileSync(LEDGER, "utf8");
    for (const line of raw.split("\n")) {
      if (!line || !line.includes(`"${today}`)) continue;
      try { out.push(JSON.parse(line)); } catch {}
    }
  } catch {}
  return out as never;
}

function wsKey(cwd: string): string {
  return cwd.includes("/orca/") ? cwd.replace(/\/$/, "").split("/").slice(-2).join("/") : basename(cwd);
}

function savingsLedgerTotals(): { kept: number; cc: number } {
  if (!existsSync(SAVINGS)) return { kept: 0, cc: 0 };
  let kept = 0, cc = 0;
  try {
    for (const line of readFileSync(SAVINGS, "utf8").split("\n")) {
      if (!line) continue;
      try { const r = JSON.parse(line); cc += r.childChars || 0; kept += r.keptOutChars || 0; } catch {}
    }
  } catch {}
  return { kept, cc };
}

// oss-web health (2026-11-29): web_search/web_fetch now depend on two Staging
// loopback containers; show their state BEFORE a session needs them.
async function webHealth(): Promise<string> {
  let ok = 0;
  for (const u of ["http://127.0.0.1:8080", "http://127.0.0.1:3002"]) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(600) });
      if (r.status < 500) ok++;
    } catch { /* down */ }
  }
  return `${ok}/2`;
}

async function buildLine(cwd: string): Promise<string> {
  const ws = wsKey(cwd);
  const rows = todayRows();
  const byWs = new Map<string, { cost: number; reqs: number; cache: number; models: Set<string> }>();
  let total = 0, cacheTok = 0, inTok = 0;
  for (const r of rows) {
    const k = wsKey(String(r.cwd || "?"));
    const d = byWs.get(k) ?? { cost: 0, reqs: 0, cache: 0, models: new Set<string>() };
    d.cost += r.costUsd || 0; d.reqs += 1; d.cache += r.tokens?.cacheRead || 0; inTok += r.tokens?.input || 0;
    d.models.add(String(r.model || "?").split("/").pop() ?? "?");
    total += r.costUsd || 0; cacheTok += r.tokens?.cacheRead || 0;
    byWs.set(k, d);
  }
  const mine = byWs.get(ws);
  // worktrees: which worktree paths were active today (from ledger cwds)
  const wts = [...byWs.keys()].filter((k) => k.startsWith(ws.replace(/\/[^/]*$/, "/")) || k === ws).length;
  // saved: cache-read tokens billed at cache price instead of fresh input.
  // flash-typical spread (0.9 vs 0.09 $/Mtok); conservative, documented.
  const savedCache = (cacheTok * (0.9 - 0.09)) / 1e6;
  const { kept, cc } = savingsLedgerTotals();
  const keptPct = cc > 0 ? (100 * kept / cc).toFixed(1) : "0";
  const models = mine ? [...mine.models].slice(0, 1).join(",") : "";
  const wtNote = wts > 1 ? ` · ${wts} worktrees` : "";
  const modelNote = models ? ` · ${models}` : "";
  const web = await webHealth();
  return `⚡ ${ws}${wtNote}${modelNote} · today $${total.toFixed(2)} · saved ≈$${savedCache.toFixed(2)} cache · ${keptPct}% ctx kept out · web ${web}`;
}

export default function orcaDashboardStatus(pi: ExtensionAPI): void {
  const refresh = (cwd: string, ui: { setStatus?: (id: string, text: string) => void } | undefined) => {
    const now = Date.now();
    if (cache && now - cache.at < REFRESH_MS) { ui?.setStatus?.("orca-dash", cache.text); return; }
    if (inflight) { void inflight.then((t) => ui?.setStatus?.("orca-dash", t)).catch(() => {}); return; }
    inflight = buildLine(resolve(cwd))
      .then((text) => { cache = { at: Date.now(), text }; return text; })
      .catch(() => "⚡ orca-dash: ledger read failed");
    void inflight.then((t) => ui?.setStatus?.("orca-dash", t)).catch(() => {});
  };
  pi.on("agent_end", (event, ctx) => {
    refresh(ctx.cwd, ctx.ui as { setStatus?: (id: string, text: string) => void } | undefined);
  });
}
