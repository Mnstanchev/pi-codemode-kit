// @description Frozen monitor manifest (1.1, #15): exactly ONE cost/behavior
// detector is hash-frozen and excluded from all steering — agents cannot
// rotate it, only the human can. Running this re-fingerprints the marathon
// cost block in extensions/openrouter-workspace-cost.ts and records the hash.
// doctor FAILs if the frozen code drifted from this manifest (rotation request
// must go through the human merge gate R-001). All OTHER guards rotate monthly.
// ARGS: {} (no args — manifest update is a deliberate kit commit)
// @tools: ctx_execute (shell)
const src = String(await tools.ctx_execute({
  language: "shell",
  code: `sed -n '/^const MARATHON_THRESHOLDS/,/^const FLASH_MODEL/p' /Users/stanchito/pi-codemode-kit/extensions/openrouter-workspace-cost.ts | shasum -a 256 | cut -c1-16`,
  timeoutMs: 15000, intent: "fingerprint frozen monitor block",
}));
const hash = String(src).trim().split("\n").pop() ?? "";
if (!/^[0-9a-f]{16}$/.test(hash)) return "freeze_monitor: could not fingerprint the detector block";
const manifest = {
  frozenDetector: "marathon-cost-thresholds (MARATHON_THRESHOLDS..FLASH_MODEL block)",
  hash, frozenAt: new Date().toISOString(),
  policy: "excluded from all steering rotation; only the human may amend (R-001). All other guards rotate monthly (1.1).",
};
try {
  await tools.ctx_execute({ language: "shell", code: `cat > /Users/stanchito/.pi/agent/frozen-monitor.json <<'FMEOF'\n${JSON.stringify(manifest)}\nFMEOF`, timeoutMs: 10000, intent: "persist frozen monitor manifest" });
} catch { /* manifest write best-effort */ }
return { hash, manifestPath: "~/.pi/agent/frozen-monitor.json" };
