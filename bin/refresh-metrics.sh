#!/usr/bin/env bash
# refresh-metrics.sh — recompute the live daily-use numbers from the two
# append-only ledgers (savings + usage) and rewrite the dated block in
# README.md and the strip in index.html. Idempotent: if the numbers did not
# change, nothing is committed. Aggregate stats only — no paths, session ids,
# or model names ever enter the public copy.
set -euo pipefail
KIT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$KIT_DIR"

python3 - <<'PYEOF'
import json, datetime, re, sys

today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()

# --- savings ledger: payload kept out of context ---
runs = [json.loads(l) for l in open("/dev/stdin")] if False else None
def load(p):
    try:
        return [json.loads(l) for l in open(p) if l.strip()]
    except FileNotFoundError:
        return []
import os
home = os.path.expanduser("~")
runs = load(home + "/.pi/codemode-savings/savings.jsonl")
ok = [r for r in runs if not r.get("isError") and r.get("childChars", 0) > 0]
cc = sum(r["childChars"] for r in ok)
oc = sum(r.get("outputChars", 0) for r in ok)
kept_pct = (1 - oc / max(cc, 1)) * 100
nruns = len(runs)
ncalls = sum(r.get("childCalls", 0) for r in ok)
per = sorted((r.get("keptOutChars", 0) / r["childChars"]) * 100 for r in ok)
med = per[len(per)//2] if per else 0
p75 = per[3*len(per)//4] if per else 0

# --- usage ledger: trailing 7 days ---
rows = load(home + "/.pi/openrouter-workspace-cost/usage.jsonl")
cut = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=7)
def ts(r):
    return datetime.datetime.fromisoformat(r["timestamp"].replace("Z", "+00:00"))
win = [r for r in rows if ts(r) >= cut]
billed = sum(r.get("tokens", {}).get("total", 0) for r in win)
cache = sum(r.get("tokens", {}).get("cacheRead", 0) for r in win)
cache_pct = cache * 100 / max(billed, 1)
nreq = len(win); nsess = len({r["sessionId"] for r in win})
# round the volatile counters: the block updates on meaningful movement, not
# on every single request that lands between two runs of this script
nreq = round(nreq / 500) * 500 or nreq
nsess = round(nsess / 10) * 10 or nsess
flash_pct = 100 * sum(1 for r in win if "flash" in r.get("model", "")) / max(nreq, 1)
fires = sum(1 for r in win if r.get("guardFired")) + sum(1 for r in win if r.get("ladderFired"))

readme_new = (
    f"**Measured in daily use, not just in the bench** (live append-only ledgers from one production "
    f"workspace, updated {today}): **{nruns} script runs** chaining **{ncalls:,} nested tool calls** — "
    f"**{cc/1e6:.1f}M characters of raw tool payload went into scripts, {oc/1e3:.0f}k characters reached "
    f"the model: {kept_pct:.1f}% kept out of context** (median run {med:.0f}%, p75 {p75:.0f}%). "
    f"The cost ledger for the trailing 7 days: **{nreq:,} requests across {nsess} sessions**, "
    f"**{cache_pct:.1f}% of billed tokens served from prompt cache**, "
    f"**{flash_pct:.0f}% of requests on the cheapest capable tier** — and the discipline guards recording "
    f"{fires} interventions when agents drifted. The kit ships both ledgers; `node bin/read-ledger.js` prints yours."
)

r = open("README.md").read()
pat = re.compile(r"\*\*Measured in daily use[^\n]*\n(?:[^\n]*\n)*(?=<a|##|Unsteered)", )
# robust: match from the marker to the sentence ending "prints yours."
pat = re.compile(r"\*\*Measured in daily use.*?prints yours\.", re.S)
if not pat.search(r):
    print("refresh-metrics: README block marker not found — nothing rewritten"); sys.exit(1)
r_new = pat.sub(readme_new, r)

i = open("index.html").read()
strip_new = (f'<p class="meta" style="margin-top:.6em">Daily use, not the bench: {nruns} script runs · '
             f'{ncalls:,} nested tool calls · <mark>{kept_pct:.1f}% of {cc/1e6:.1f}M chars of tool payload '
             f'kept out of context</mark> · {cache_pct:.1f}% of billed tokens served from cache '
             f'(live ledgers, {today})</p>')
i_new = re.sub(r'<p class="meta" style="margin-top:\.6em">Daily use[^<]*(?:<mark>[^<]*</mark>[^<]*)*</p>', strip_new, i)
i_new = re.sub(r"measured per script — [\d.]+% kept out in daily use\.",
               f"measured per script — {kept_pct:.1f}% kept out in daily use.", i_new)

changed = r_new != r or i_new != i
open("README.md", "w").write(r_new)
open("index.html", "w").write(i_new)
print(f"refresh-metrics: {nruns} runs, {ncalls} calls, kept-out {kept_pct:.1f}%, cache {cache_pct:.1f}%, "
      f"{nreq} reqs/{nsess} sessions, {fires} guard interventions — " + ("CHANGED" if changed else "unchanged"))
sys.exit(0 if changed else 2)
PYEOF
RC=$?
if [ $RC -eq 0 ]; then
  git add README.md index.html
  git commit -q -m "metrics: refresh daily-use numbers from the live ledgers ($(date +%F))"
  git push origin HEAD
  echo "refresh-metrics: committed and pushed."
elif [ $RC -eq 2 ]; then
  git checkout -q README.md index.html 2>/dev/null || true
fi
exit $RC
