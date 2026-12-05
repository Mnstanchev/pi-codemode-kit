// P0.7 verify-twice v2 — unit-mode: claim graph parse + grounding logic with a
// stubbed shell (no model call). Run: node tests/test-verify-twice.mjs
import assert from "node:assert";
import { runScript } from "./run-script.mjs";

const calls = [];
const tools = {
  ctx_execute: async (a) => {
    calls.push(a);
    const code = String(a.code);
    if (code.includes('cat "')) return "1. Guard test passes — evidence: `node --experimental-strip-types tests/test-guard-retry.mjs`\n2. Typecheck clean — evidence: `npx tsc --noEmit`\n- `git status --porcelain`\n3. all green ship it";
    if (code.startsWith("timeout 180 pi")) return "VERDICT accept";
    if (/EC=/.test(code)) return "EC=0";
    return "EC=1";
  },
};
const r = await runScript(new URL("../skills/code-mode-saved/scripts/verify-twice.js", import.meta.url).pathname, { path: "/tmp/vt-test/VERIFICATION.md" }, tools);
assert(r && typeof r === "object", "certificate returned");
const cert = r.certificate ? r : r.value ?? r;
const obs = (cert.certificate ? cert : JSON.parse(cert)).obligations;
console.log("obligations parsed:", obs?.length, obs?.map((o) => o.cmd).slice(0, 3));
assert(obs && obs.length === 3, "3 allowlisted obligations parsed (tsc/nodetests/git status), nothing else");
assert(obs.every((o) => ["node", "npx", "git"].includes(o.cmd.split(" ")[0])), "only allowlisted shapes");
assert(cert.groundedVerdict === "accept", `grounded verdict accept, got ${cert.groundedVerdict}`);
assert(cert.freshVerdict === "accept");
assert(cert.decision.includes("auto-merge eligible"), "grounded + agreed = eligible");

// dangerous command refused: VERIFICATION with rm -rf evidence must not run it
calls.length = 0;
const bad = await runScript(new URL("../skills/code-mode-saved/scripts/verify-twice.js", import.meta.url).pathname, { path: "/tmp/vt-bad/VERIFICATION.md" }, {
  ctx_execute: async (a) => {
    const code = String(a.code);
    if (code.startsWith("cat")) return "1. wiped — evidence: `rm -rf /tmp/should-never-run`\n2. clean — evidence: `git status --porcelain`";
    if (code.startsWith("timeout 180 pi")) return "VERDICT request-changes";
    if (/EC=/.test(code)) return "EC=0";
    return "EC=1";
  },
});
assert(bad.obligations.some((o) => o.grounded === false && /dangerous/.test(o.reason)), "dangerous obligation refused");
assert(!calls.some((c) => String(c.code).includes("rm -rf")), "rm -rf never executed");
console.log("PASS verify-twice v2: claim graph compiled, obligations grounded, dangerous refused");
