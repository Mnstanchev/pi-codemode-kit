# Hint: load-testing a pi extension (R-010 v2 churn guard, 2026-12-08)

Failed-streak lesson: do NOT try jiti CLI flags (`-e`/`--eval` don't exist; `createJiti` isn't exported from jiti.cjs dist). The working form is R-008's fixture pattern:

**Load with Node type stripping + a mocked `pi`/`ctx`, invoke the registered handler directly:**

```js
// tests/test-<guard>.mjs
const handlers = {};
const pi = { on: (name, fn) => { handlers[name] = fn; } };
const mod = await import(new URL("../<extension>.ts", import.meta.url));
await (mod.default ?? mod)(pi);
const ctx = {
  sessionManager: { getSessionId: () => "test-session" },
  model: { id: "z-ai/glm-5.3-flash", provider: "openrouter", contextWindow: 1_000_000 },
  cwd: "/tmp",
  ui: { notify: (...a) => calls.push(a.join(" | ")) },
};
await handlers.message_end({ message: assistantMsg }, ctx);
```

Run: `cd ~/.pi/agent/extensions && node --experimental-strip-types tests/test-churn-guard.mjs`

Traps:
- `ctx.model` needs **`provider: "openrouter"`** — message_end gates on it and silently returns otherwise (zero notifications = you forgot it).
- Assert on `ui.notify` text, not `injectSteering` text — steer delivery goes to the session (deliverSteer), only toasts reach `notify`.
- Relative `.ts` imports inside the extension (`./steer.ts`) resolve via type stripping — no build step needed.
