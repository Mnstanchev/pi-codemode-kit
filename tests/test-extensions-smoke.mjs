// Smoke test for the INSTALLED extensions (incl. workspace-only extras the kit does
// not ship: orca-*, cbmem, oss-web, rtk, tool-evict, guardrails, canary, image-gc).
// typecheck covers their types; this loads each module and runs its setup against a
// stub pi so a broken export or a throwing init fails the gate instead of the session.
process.env.PI_LEDGER_DIR = "/tmp/pi-ledger-smoke-" + process.pid;
import assert from "node:assert";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const HOME = process.env.REAL_HOME || process.env.HOME;
const DIR = join(HOME, ".pi/agent/extensions");
// kit-shipped extensions are the strict subset (shipped + tested); extras are smoke-only
const KIT_EXT = join(process.cwd(), "extensions");
if (!existsSync(DIR)) { console.log("extensions smoke: no installed extensions dir, skipped"); process.exit(0); }

const noop = () => {};
const stubPi = {
  on: (name, h) => { handlers[name] = h; },
  registerTool: (t) => { tools.push(t); },
  registerCommand: () => {},
  exec: async () => ({ stdout: "", stderr: "", code: 0 }),
  ui: { notify: noop, setStatus: noop, setWidget: noop, setTitle: noop },
  titlebar: { set: noop, update: noop, clear: noop },
  getSessionName: () => "smoke",
  config: {},
  logger: { info: noop, warn: noop, error: noop, debug: noop },
};
let handlers = {};
const tools = [];
// unknown API members resolve to a no-op so a harmless new API does not fail the smoke
const pi = new Proxy(stubPi, { get: (t, k) => (k in t ? t[k] : noop) });

const files = readdirSync(DIR).filter(f => f.endsWith(".ts") && !f.startsWith("_"));
let loaded = 0, skipped = 0;
for (const f of files) {
  if (f === "orca-pi-common.ts" || f === "orca-dashboard-status.ts") { skipped++; continue; } // lib-only / needs runtime, covered by typecheck
  let mod;
  try {
    mod = await import(join(DIR, f));
  } catch (e) {
    // bare-specifier dependency (e.g. @sinclair/typebox) only resolves inside the pi runtime
    if (e && e.code === "ERR_MODULE_NOT_FOUND") { skipped++; console.log(`  skip ${f}: ${String(e.message).split("\n")[0].slice(0, 90)}`); continue; }
    throw e;
  }
  const init = mod.default;
  assert.equal(typeof init, "function", `${f}: no default export function`);
  handlers = {}; tools.length = 0;
  const r = init(pi);
  if (r && typeof r.then === "function") await r;
  // library-style extensions and config-gated ones legitimately register nothing;
  // but a module that calls pi.on / registerTool in source must register when loaded
  // Kit-shipped extensions must register on load. Workspace-only extras are checked
  // for load-cleanliness only: several gate on runtime/config (Orca, CONFIGURED).
  const isKit = existsSync(join(KIT_EXT, f));
  if (isKit && /\bpi\.(on|registerTool)\s*\(/.test(readFileSync(join(DIR, f), "utf8"))) {
    const named = Object.keys(mod).filter(k => k !== "default").length;
    assert.ok(Object.keys(handlers).length + tools.length > 0 || named > 0, `${f}: calls pi.on/registerTool but registered nothing`);
  }
  loaded++;
}
assert.ok(loaded >= 9, `expected >=9 extensions loaded, got ${loaded}`);
console.log(`extensions smoke: ${loaded} loaded, ${skipped} skipped (of ${files.length})`);
