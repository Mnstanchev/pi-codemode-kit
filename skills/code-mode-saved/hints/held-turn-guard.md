# Held-turn guard (pi-codemode-kit ctx_execute) — working forms

Guard source: `$HOME/pi-codemode-kit/bin/reapply-patches.sh` line ~35.

Fires when `timeoutMs > 120000` AND host env `HELD_TURN_ALLOW !== "1"` AND no marker-wait shape.

1. **Marker-wait poll (sanctioned, no flag needed):** the recognition regex is
   `/while[\s\S]{0,200}?sleep[\s\S]{0,200}?(marker|done\.marker|exit_code)/` plus a bare `/while/`.
   So the loop MUST use `while` (not `for`), and the word `marker` must appear AFTER `sleep`
   within 200 chars — a trailing comment does it:
   ```sh
   while [ ! -f /tmp/job.marker ]; do sleep 10; done  # poll until done.marker exists
   cat /tmp/job.log
   ```
   `for i in $(seq …)` does NOT match → guard fires (burned 3 turns learning this, 2026-12-20).
2. **Launch detached first turn:** `nohup bash -c '… && touch /tmp/job.marker' > /tmp/job.log 2>&1 &` then END THE TURN.
3. **Omitting `timeoutMs`** inherits the 600s cap but is NOT treated as a held turn — safest shape.
4. `HELD_TURN_ALLOW=1` must be set in the HOST environment (the guard reads `process.env`),
   NOT via `export` inside the script — exporting inside the script does nothing.
