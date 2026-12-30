#!/usr/bin/env bash
# refresh-metrics.sh — THE single writer of every dynamic number in the public
# copy. Recomputes both append-only ledgers (savings + usage) and rewrites ALL
# live slots: README (hero ledger line, image alt, gain-table cell, honest-math
# bullet, daily-use block, reference-point line, hero SVG texts) and index.html
# (hero strip, statement mark, meta descriptions). Idempotent — commits and
# pushes only when a slot actually changed; exits 2 otherwise. Aggregate stats
# only: no paths, session ids, or model names enter the public copy.
set -euo pipefail
KIT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$KIT_DIR"

MCP_TOOLS="${1:-}" python3 - <<'PYEOF'
import json, datetime, re, os, sys

today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
home = os.path.expanduser("~")

def load(p):
    try: return [json.loads(l) for l in open(p) if l.strip()]
    except FileNotFoundError: return []

# --- savings ledger ---
runs = load(home + "/.pi/codemode-savings/savings.jsonl")
ok = [r for r in runs if not r.get("isError") and r.get("childChars", 0) > 0]
cc = sum(r["childChars"] for r in ok)
oc = sum(r.get("outputChars", 0) for r in ok)
kept = (1 - oc / max(cc, 1)) * 100
nruns = len(runs)
ncalls = sum(r.get("childCalls", 0) for r in ok)
per = sorted((r.get("keptOutChars", 0) / r["childChars"]) * 100 for r in ok)
med = per[len(per)//2] if per else 0
p75 = per[3*len(per)//4] if per else 0
mean = sum(per) / len(per) if per else 0
outs = sorted(r.get("outputChars", 0) for r in ok)
med_out = outs[len(outs)//2] if outs else 0

# --- usage ledger, trailing 7 days ---
rows = load(home + "/.pi/openrouter-workspace-cost/usage.jsonl")
cut = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=7)
ts = lambda r: datetime.datetime.fromisoformat(r["timestamp"].replace("Z", "+00:00"))
win = [r for r in rows if ts(r) >= cut]
billed = sum(r.get("tokens", {}).get("total", 0) for r in win)
cache = sum(r.get("tokens", {}).get("cacheRead", 0) for r in win)
cache_pct = cache * 100 / max(billed, 1)
nreq = len(win); nsess = len({r["sessionId"] for r in win})
nreq = round(nreq / 500) * 500 or nreq
nsess = round(nsess / 10) * 10 or nsess
flash_pct = 100 * sum(1 for r in win if "flash" in r.get("model", "")) / max(nreq, 1)
fires = sum(1 for r in win if r.get("guardFired")) + sum(1 for r in win if r.get("ladderFired"))

missing = []
MCP_TOOLS = os.environ.get("MCP_TOOLS")  # current MCP catalog size: measure with mcp({}) in a pi session
def sub(text, pat, repl, label, count=1, flags=0):
    new, n = re.subn(pat, repl, text, count=count, flags=flags)
    if n == 0: missing.append(label)
    return new

# ---------- README ----------
r = open("README.md").read()

hero_line = (f"**Live ledgers, {today}:** {nruns} script runs · {ncalls:,} nested tool calls · "
             f"**{kept:.1f}% of {cc/1e6:.1f}M chars of tool payload kept out of context** · "
             f"{cache_pct:.1f}% of billed tokens served from prompt cache. Measured, append-only — see below.")
r = sub(r, r"\*\*Live ledgers, \d{4}-\d{2}-\d{2}:\*\*[^\n]*", hero_line, "hero line")

alt = (f'alt="Code Mode vs MCP tool calling, measured in daily use: {cc/1e6:.1f}M chars of tool payload '
       f'vs {oc/1e3:.0f}k returned — {kept:.1f}% kept out of context window across {ncalls:,} nested calls; '
       f'427 tool schemas down to 0"')
r = sub(r, r'alt="Code Mode vs MCP tool calling[^"]*"', alt, "img alt")
if MCP_TOOLS: alt = re.sub(r"(\d[\d,]*) tool schemas down to 0", f"{int(MCP_TOOLS):,} tool schemas down to 0", alt)

r = sub(r, r"\*\*\d+(?:\.\d)?% of payload kept out(?: in daily use)?\*\* \([^)]*\), measured [^|]*by the savings ledger",
        f"**{kept:.1f}% of payload kept out in daily use** (aggregate across runs — median run {med:.0f}%, mean {mean:.0f}%; 85–91% bench band), measured by the savings ledger",
        "gain-table cell")

r = sub(r, r"- \*\*Per bulk step:\*\* \d+(?:\.\d)?% of tool payload never enters context[^\n]*",
        f"- **Per bulk step:** {kept:.1f}% of tool payload never enters context — live today (aggregate; median run {med:.0f}%, mean {mean:.0f}%; 85–91% bench band)",
        "honest-math bullet")

daily = (f"**Measured in daily use, not just in the bench** (live append-only ledgers from one production "
         f"workspace, updated {today}): **{nruns} script runs** chaining **{ncalls:,} nested tool calls** — "
         f"**{cc/1e6:.1f}M characters of raw tool payload went into scripts, {oc/1e3:.0f}k characters reached "
         f"the model: {kept:.1f}% kept out of context** (median run {med:.0f}%, p75 {p75:.0f}%). "
         f"The cost ledger for the trailing 7 days: **{nreq:,} requests across {nsess} sessions**, "
         f"**{cache_pct:.1f}% of billed tokens served from prompt cache**, "
         f"**{flash_pct:.0f}% of requests on the cheapest capable tier** — and the discipline guards recording "
         f"{fires} interventions when agents drifted. The kit ships both ledgers; `node bin/read-ledger.js` prints yours.")
r = sub(r, r"\*\*Measured in daily use.*?prints yours\.", daily, "daily-use block", flags=re.S)

ref = (f"**Reference point from a real workspace** (11 repos, production servers, 18 MCP servers): "
       f"**{nruns} agent-written script runs to date**, median output {med_out:.0f} characters, "
       f"~50% end-to-end cost reduction on agent-heavy sessions. Your numbers will differ — the kit *measures* yours.")
r = sub(r, r"\*\*Reference point from a real workspace\*\*.*?the kit \*measures\* yours\.", ref, "reference point", flags=re.S)

open("README.md", "w").write(r)

# ---------- hero SVG ----------
svg = open("assets/context.svg").read()
svg = sub(svg, r"Code Mode, measured in daily use \(\d{4}-\d{2}-\d{2}\) — \d+ script runs, [\d,]+ nested tool calls",
        f"Code Mode, measured in daily use ({today}) — {nruns} script runs, {ncalls:,} nested tool calls", "svg title")
svg = sub(svg, r"[\d.]+M chars of raw tool payload — would be re-read on every turn",
        f"{cc/1e6:.1f}M chars of raw tool payload — would be re-read on every turn", "svg payload")
svg = sub(svg, r"[\d.]+k chars — only the answers returned",
        f"{oc/1e3:.0f}k chars — only the answers returned", "svg returned")
svg = sub(svg, r'(<text x="620" y="132"[^>]*>)[\d.]+%(</text>)', rf"\g<1>{kept:.1f}%\g<2>", "svg big pct")
svg = sub(svg, r"(\d[\d,]*) → 0", f"{int(MCP_TOOLS):,} → 0", "svg schema count", flags=0) if MCP_TOOLS else svg
open("assets/context.svg", "w").write(svg)
# the chart exists in THREE copies: assets/ (README via camo), docs/site/ (Pages
# source), and the gh-pages root (deployed site). Keep them identical — a stale
# twin was serving the old numbers for a full day (2026-11-29 incident).
open("docs/site/context.svg", "w").write(svg)

# ---------- index.html ----------
i = open("index.html").read()
strip_new = (f'<p class="meta" style="margin-top:.6em">Daily use, not the bench: {nruns} script runs · '
             f'{ncalls:,} nested tool calls · <mark>{kept:.1f}% of {cc/1e6:.1f}M chars of tool payload '
             f'kept out of context</mark> · {cache_pct:.1f}% of billed tokens served from cache '
             f'(live ledgers, {today})</p>')
i = sub(i, r'<p class="meta" style="margin-top:\.6em">Daily use[^<]*(?:<mark>[^<]*</mark>[^<]*)*</p>', strip_new, "index strip")
i = sub(i, r"<mark>Per bulk step, \d+(?:\.\d)?%</mark>", f"<mark>Per bulk step, {kept:.1f}%</mark>", "index statement")
i = sub(i, r"\d+(?:\.\d)?% of tool payloads kept out of context(?: in daily use)?(?: \(85–91% bench\))?, measured per script(?: — \d+(?:\.\d)?% kept out in daily use)?\.",
        f"{kept:.1f}% of tool payloads kept out of context in daily use (85–91% bench), measured per script.", "index meta desc")
i = sub(i, r"\d+(?:\.\d)?% of tool payloads kept out of the context window(?: in daily use)?(?: \(85–91% bench\))?, measured per script\.",
        f"{kept:.1f}% of tool payloads kept out of the context window in daily use (85–91% bench), measured per script.", "index schema desc")
open("index.html", "w").write(i)

changed = False
for f in ("README.md", "index.html", "assets/context.svg"):
    if os.system(f"git diff --quiet -- '{f}'") != 0: changed = True
if missing:
    print("refresh-metrics: MISSING SLOTS (stale copy left in place):", ", ".join(missing))
print(f"refresh-metrics: {nruns} runs, {ncalls:,} calls, kept-out {kept:.1f}%, cache {cache_pct:.1f}%, "
      f"{nreq:,} reqs/{nsess} sessions, {fires} interventions — " + ("CHANGED" if changed else "unchanged"))
sys.exit(0 if changed else 2)
PYEOF
RC=$?
if [ $RC -eq 0 ]; then
  git add README.md index.html assets/context.svg docs/site/context.svg
  if [ -f .sync-markers ] && git diff --cached --name-only | xargs grep -Flf .sync-markers 2>/dev/null | grep -q .; then
    echo "BLOCKED: personal markers in metrics output — not committing"; git reset -q; exit 1
  fi
  git commit -q -m "metrics: refresh all live slots from the ledgers ($(date +%F))"
  git push origin HEAD
  echo "refresh-metrics: committed and pushed."
  # deploy to gh-pages: site index.html + current chart
  git fetch origin gh-pages -q
  GHP=$(mktemp -d)
  git worktree add -q --detach "$GHP" origin/gh-pages
  cp docs/site/index.html "$GHP/index.html"
  cp docs/site/context.svg "$GHP/context.svg"
  cp docs/site/savings.svg "$GHP/savings.svg" 2>/dev/null || true
  (cd "$GHP" && git add -A && git commit -q -m "site: live metrics ($(date +%F))" && git push origin HEAD:gh-pages) && echo "refresh-metrics: gh-pages deployed."
  git worktree remove --force "$GHP"
elif [ $RC -eq 2 ]; then
  git checkout -q README.md index.html assets/context.svg 2>/dev/null || true
fi
exit $RC
