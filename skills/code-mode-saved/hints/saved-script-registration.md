# Hint: adding a script to the run_saved_script library (R-016, 2026-12-08)

Failed-streak lesson: run_saved_script does NOT read the kit source dir — it reads the DEPLOYED copy in `~/.pi/agent/skills/code-mode-saved/scripts/`. Editing the kit or its `.script-manifest.sha256` directly does nothing until deploy.

**Working procedure (verified with tier_route):**
1. Write `~/pi-codemode-kit/skills/code-mode-saved/scripts/<name>.js` with an `// @description` header; params come from `ARGS`.
2. Add a `## <name>` section to the kit `skills/code-mode-saved/SKILL.md`.
3. Run `bash ~/pi-codemode-kit/install.sh` — it copies the kit into `~/.pi/agent/` (R-016: deployed files are build artifacts; never hand-edit them).
4. Verify with `run_saved_script(name="<name>", args={...})` — it must appear in the runner's available list.

Traps:
- `.script-manifest.sha256` is a hash listing, not a registry — appending a line registers nothing.
- If `run_saved_script` fails once, retrying with byte-identical args is denied (P0.3) — vary args when retesting.
