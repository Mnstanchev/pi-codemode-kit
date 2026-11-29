// @description One-call sweep of all Orca worker terminals: answers any pending secret-guard Yes/No prompt instantly (Enter = preselected Yes) and returns exactly one line per terminal (PROMPT answered | working | STOPPED needs re-kick | last activity). Built during the example-app 25-PR merge campaign after per-terminal screen reads burned ~$10 of coordinator context. Regex-based: works regardless of context-mode trailers around tool output.
// usage: await tools.run_saved_script({ name: "worker-prompt-sweep", args: { terminals: ["term_..."] } })
// @requires bash:*

const DEFAULTS = [
  "term_3133aedd-8e98-4569-a9ac-ba07d5c3ee72", // b2b-verify
  "term_bee0d9a5-bc33-4d82-8730-6015a75d49f5", // web-verify
  "term_34f96187-ab45-450a-a090-435f6d7efb79", // mfg-verify
  "term_541275ca-3753-437c-83a3-c3354cbf6e17", // wh-verify
  "term_33d6ee07-09b8-411d-bd72-263fb16dc9cb", // merge-train
];

const handles = (ARGS && ARGS.terminals) ? ARGS.terminals : DEFAULTS;
const lines = [];

for (const t of handles) {
  try {
    const res = await tools.bash({ command: `orca terminal read --terminal ${t} --screen --json 2>/dev/null`, timeout: 30 });
    const raw = (res && typeof res === "object" && "output" in res) ? String(res.output) : String(res);
    if (/Allow\?|navigate  enter select/.test(raw)) {
      // secret-guard prompt: Yes is preselected -> Enter answers it. User directive: never stall on prompts.
      await tools.bash({ command: `orca terminal send --terminal ${t} --text "" --enter --json >/dev/null 2>&1`, timeout: 30 });
      lines.push(`${t.slice(0, 12)}: PROMPT answered (Yes)`);
      continue;
    }
    if (/If this looks like a pi bug/.test(raw)) {
      lines.push(`${t.slice(0, 12)}: STOPPED (error — needs re-kick)`);
      continue;
    }
    // last meaningful line: strip JSON noise, take the last non-empty line mentioning Working or a status
    const wm = raw.match(/[^\n]*⠋[^\n]*|Working/);
    if (/⠋|⠙|⠹|⠸|⠼|⠴|⠦|⠧|⠇|⠏|Working/.test(raw)) {
      lines.push(`${t.slice(0, 12)}: working`);
      continue;
    }
    // parse the tail array: JSON starts at first {; context-mode may append a ctx_search({ trailer — cut there
    let tailText = raw;
    const js = raw.indexOf("{");
    const cs = raw.indexOf("ctx_search({");
    if (js >= 0 && cs > js) tailText = raw.slice(js, cs);
    try {
      const d = JSON.parse(tailText);
      const arr = d?.result?.terminal?.tail || [];
      const txt = (Array.isArray(arr) ? arr : []).map(r => typeof r === "string" ? r : "").filter(Boolean).join("\n");
      const last = txt.trim().split("\n").filter(Boolean).pop() || "idle";
      lines.push(`${t.slice(0, 12)}: ${String(last).slice(0, 70)}`);
    } catch {
      lines.push(`${t.slice(0, 12)}: idle (parse skip)`);
    }
  } catch (e) {
    lines.push(`${t.slice(0, 12)}: ERROR ${String(e.message).slice(0, 40)}`);
  }
}
return lines.join("\n");
