# Held-turn guard: long background waits in ctx_execute

The guard rejects any ctx_execute that can block >120s (timeoutMs>120000), even with a
`until grep -q MARKER` loop — the "marker-wait shape is exempt" promise did not hold in
practice (2026-07, steer-live2 session; 4 rejected variants incl. HELD_TURN_ALLOW export,
which cannot work because the check runs before the script).

Working form:
1. Launch detached from a plain bash call: `nohup bash job.sh > log 2>&1 & echo $!`
2. Wait in ctx_execute chunks of timeoutMs=120000 with the `until grep -q DONE log; do sleep 2; done` loop; on timeout the tool suggests `background: true` (unverified).
3. Before any long wait, verify the job actually started: `tail log` — a missing script
   (e.g. `bash: job.sh: No such file or directory`) makes every wait loop a guaranteed
   120s burn. Identical-retry deny also fires on byte-identical reruns; vary input.
