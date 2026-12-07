// Checkpoint chain logic (PLAN §2 B2/B3) — pure, unit-testable.
// A worktree's HANDOFF.md carries `checkpoint-chain: N`; each auto-resume
// bumps N. Caps: max 3 chain links, minimum 15 min between auto-resumes.

/** Number of checkpoint-chain links already used (0 if no marker). */
export function parseChain(handoffText) {
  const m = /checkpoint-chain:\s*(\d+)/.exec(handoffText || "");
  return m ? Number(m[1]) : 0;
}

/** Decide whether an auto-resume may happen. Pure. */
export function decide({ handoffText = "", lastResumeMs = 0, nowMs = Date.now(), maxChain = 3, minGapMs = 15 * 60_000 } = {}) {
  if (!handoffText || !handoffText.trim()) return { allow: false, chain: 0, reason: "no-handoff" };
  const chain = parseChain(handoffText);
  if (chain >= maxChain) return { allow: false, chain, reason: "chain-cap" };
  if (nowMs - lastResumeMs < minGapMs) return { allow: false, chain, reason: "min-gap" };
  return { allow: true, chain: chain + 1, reason: "ok" };
}

/** Return handoff text with the chain marker set to `chain` (adds it if absent). */
export function bumpChain(handoffText, chain) {
  if (/checkpoint-chain:\s*\d+/.test(handoffText || "")) {
    return handoffText.replace(/checkpoint-chain:\s*\d+/, `checkpoint-chain: ${chain}`);
  }
  const base = handoffText || "";
  return base + (base.endsWith("\n") ? "" : "\n") + `\ncheckpoint-chain: ${chain}\n`;
}
