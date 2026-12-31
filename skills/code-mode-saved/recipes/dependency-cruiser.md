# Recipe — add dependency-cruiser architecture fitness check (report-only)

Validated on example-app.bg (2026-11-29, commit 3f6f817, worker jellyfish). Use
this recipe for the next repo (example-site.bg) instead of rediscovering the
config schema — do NOT grep node_modules.

## Steps

1. `npm i -D dependency-cruiser --no-fund --no-scan` at repo root.
2. Copy the config template below to `.dependency-cruiser.cjs`; edit the
   service folders to the repo's real layout (`ls` the root first — one call).
3. Add to root package.json scripts:
   `"arch:check": "depcruise <service-folders> --config .dependency-cruiser.cjs"`
4. Run once; record counts by rule. Optionally add one CI step in the unit job
   (warn/info severities exit 0, so it never fails the gate until promoted).

## Config template (proven, example-app.bg)

```js
/** First-pass architecture fitness check — report only, not a gate. */
module.exports = {
  forbidden: [
    { name: 'no-circular', severity: 'warn', from: {}, to: { circular: true } },
    {
      name: 'no-orphans', severity: 'info',
      from: { orphan: true, pathNot: ['[.]d[.]ts$', '(^|/)tsconfig[.]json$'] },
      to: {},
    },
    {
      name: 'bus-only-coupling', severity: 'warn',
      comment: 'services couple only via the bus SDK; no direct cross-folder imports',
      from: { path: '^(?<svc>modules/[^/]+|api|webshop)/src/' },
      to: { path: '^(modules/[^/]+|api|webshop|desktop)/src/', pathNot: ['^$1/'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' }, // judge repo-internal structure only
    tsConfig: { fileName: './tsconfig.json' },
  },
};
```

## Notes from the example-app.bg run

- `doNotFollow: node_modules` is mandatory — without it the SDK's internal
  cycles dominate and bury repo findings.
- Baseline on example-app.bg: 0 circular, 0 bus-coupling violations, 4 orphans
  (entry/boundary files — left as-is, report-only).
- Promote `no-circular` to severity `error` only after the orphan cleanup.
