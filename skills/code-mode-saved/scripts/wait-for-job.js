// @description THE sanctioned no-sleep-poll pattern as ONE call: start a job
// detached, wait for its exit INSIDE this ctx_execute (poll loop in the
// subprocess — never in a model turn), print only the final summary. The model
// turn never sleeps; the guard's sleep-poll detector never fires. Replaces the
// mt-task82 "hold the turn watching a log" pattern that cost 4 warnings.
// ARGS: { cmd: "<shell command>", log?: "/tmp/job.log", timeoutS?: 1800, done?: "<exit marker string>" }
// @tools: ctx_execute (shell)
const cmd = ARGS.cmd;
if (!cmd) return "wait-for-job: no cmd given";
const log = ARGS.log || `/tmp/wait-job-${Date.now()}.log`;
const timeoutS = ARGS.timeoutS || 1800;
const code = `
rm -f ${log}
nohup bash -c ${JSON.stringify(cmd)} > ${log} 2>&1 &
pid=$!
echo "started pid=$pid"
elapsed=0
while kill -0 $pid 2>/dev/null && [ $elapsed -lt ${timeoutS} ]; do
  sleep 5; elapsed=$((elapsed+5))
done
if kill -0 $pid 2>/dev/null; then echo "TIMEOUT after ${timeoutS}s (still running, pid=$pid)"; kill $pid 2>/dev/null; exit 3; fi
wait $pid; rc=$?
echo "=== exit=$rc elapsed=$elapsed s ==="
tail -n 25 ${log}
`;
const out = await tools.ctx_execute({ language: "shell", code, intent: "job wait exit summary", timeoutMs: Math.min(timeoutS * 1000 + 15000, 600000) });
return out;
