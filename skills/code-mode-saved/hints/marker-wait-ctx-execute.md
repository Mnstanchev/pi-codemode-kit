# Hint: marker-wait inside ctx_execute without ETIMEDOUT

ctx_execute kills the process at its own ~110s budget. A poll loop of N sleeps only
fits if the TOTAL sleep time stays ≤ ~80s, otherwise the last `sleep N` spawn gets
ETIMEDOUT and the whole script dies (its prior output is lost too).

Working shape (proven in the example-app.bg import verification, 2026-12-07):

- Launch the long job detached FIRST: `execSync("nohup bash -c '...long job...; echo DONE > /tmp/marker' >/dev/null 2>&1 &")`.
- Poll in ctx_execute with sleeps INSIDE the script, keeping total ≤ 80s:
  loop max ~6 iterations of `execSync('sleep 11', {timeout:15000})`, break on the marker.
- If the job needs longer: END THE TURN after launching, and let the next call poll again.
- Never `execSync('sleep 20'+)` as the last statement — it's the one that gets killed.
- Verify with a SEPARATE small script after the marker (only psql/log greps, no sleeps).
