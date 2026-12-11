# ctx_execute through codemode: shell interpolation

- Do not put shell `${VAR}` inside a JavaScript template literal, including `String.raw`; JavaScript evaluates it. Use an ordinary quoted JS string with `\n`, JS concatenation, or shell concatenation such as `"$PREFIX"$VAR"_suffix"`.
- Shell `$F_suffix` reads variable `F_suffix`, not `F`. Use `${F}_suffix` in a non-template JS string, or `"$F"_suffix`.
- A denied byte-identical retry needs a real input change; do not resend it.
- For commands that may exceed 120 seconds, use the detached-job/marker-wait form or an explicit justified `HELD_TURN_ALLOW=1`; do not repeatedly retry a blocked long call.
- Prefer Python for multi-file data audits: it avoids shell/JavaScript interpolation entirely and can print only the filtered summary.
