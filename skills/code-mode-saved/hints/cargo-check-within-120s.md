# Long cargo check/test inside one ctx_execute (<=120s cap)

Guard blocks timeoutMs>120000 unless a marker-wait shape is seen. Working form:
launch in background writing a marker, poll up to ~100s inside the same script, timeoutMs=110000.

```sh
cd <crate>
rm -f /tmp/cargo-check.marker /tmp/cargo-check.log
( cargo check --quiet && cargo test --quiet ) > /tmp/cargo-check.log 2>&1; echo $? > /tmp/cargo-check.marker &
for i in $(seq 1 50); do [ -f /tmp/cargo-check.marker ] && break; sleep 2; done
echo "exit=$(cat /tmp/cargo-check.marker 2>/dev/null || echo running)"; tail -8 /tmp/cargo-check.log
```
If still running, poll again next turn (do not identical-retry).
