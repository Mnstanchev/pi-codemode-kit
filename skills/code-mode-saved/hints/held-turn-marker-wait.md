# Held-turn guard: the marker-wait shape that passes

The guard (pi-codemode-kit reapply-patches.sh) allows a >120s ctx_execute only if the code matches:

```js
/while[\s\S]{0,200}?sleep[\s\S]{0,200}?(marker|done\.marker|exit_code)/.test(code) && /while/.test(code)
```

So the wait must literally look like (word `while`, then `sleep`, then `marker` — all close together):

```bash
while [ ! -f /tmp/job.marker ] && [ ! -f /tmp/job.done ]; do sleep 20; done
```

`until`, `for` loops, or `.done` without the word `marker` nearby do NOT pass.
Launch detached with `nohup ... ; touch /tmp/job.done` first, end the turn, then run the wait.
