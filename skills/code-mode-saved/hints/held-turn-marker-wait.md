# Hint: held-turn marker-wait shape (ctx_execute)

The guard accepts a >120s wait ONLY when the code text matches, in order:
`/while[\s\S]{0,200}?sleep[\s\S]{0,200}?(marker|done\.marker|exit_code)/` AND contains `while`.

So the poll loop must be a literal `while` (not `until`), `sleep` AFTER `while`,
and the literal word `marker` AFTER `sleep` within 200 chars. Working one-liner:

```sh
while [ ! -f /tmp/job.marker ]; do sleep 5; done # poll completion marker
```

(`# poll completion marker` comment satisfies the trailing `marker` match.)
Launch the job detached first with `nohup ... &`, `touch /tmp/job.marker` at its end,
then ONE ctx_execute with the loop above and a long timeoutMs.

Detected in: ~/pi-codemode-kit/bin (reapply-patches.sh injects the guard).
