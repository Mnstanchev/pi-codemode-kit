// @description Read several files in ONE call (ladder-safe). Replaces the
// read×N / cat×N sequences that fire the discovery-ladder guard (6 raw calls
// in a row). One ctx_execute prints each file with a header; optionally only
// the sections matching a regex (grep -n -C). Large output is cut per file so
// a 3-file sweep stays well under the ~20-line spirit — use grep for surgical
// reads, omit it for full small files.
// ARGS: { paths: ["<path>", ...], grep?: "<regex>", context?: 3, maxBytes?: 20000 }
// @tools: ctx_execute (shell)
async function run() {
  const paths = (ARGS.paths || []).filter(Boolean);
  if (!paths.length) return "read_files: no paths given";
  const ctx_ = ARGS.context ?? 3;
  const max = ARGS.maxBytes ?? 20000;
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const code = [
    ...paths.map((p) =>
      `echo "===== FILE ${p}"; ` +
      (ARGS.grep
        ? `grep -n -C ${ctx_} -E ${q(ARGS.grep)} ${q(p)} 2>&1 | head -c ${max} || true`
        : `if [ -f ${q(p)} ]; then head -c ${max} ${q(p)}; if [ "$(wc -c < ${q(p)})" -gt ${max} ]; then echo "...[truncated at ${max}B]"; fi; else echo "MISSING: ${p}"; fi`)
    ),
    `true`, // never let a per-file condition's exit status fail the whole sweep
  ].join("\n");
  return await tools.ctx_execute({ language: "shell", code, timeoutMs: 30000 });
}
return run();
