#!/usr/bin/env bash
# spend-report.sh — what we ACTUALLY spent vs what the same usage would have cost.
# Two counterfactuals, both from measured ledgers, no modeling beyond pricing:
#   A) MODEL COUNTERFACTUAL: the exact tokens you billed, re-priced at other
#      OpenRouter models' live /api/v1/models prices (cache-read at 0.1x prompt,
#      provider standard, same assumption as bin/counterfactual).
#   B) NO-CACHE COUNTERFACTUAL: every cache-read token re-priced at full input
#      rate — what sloppy cache discipline (or a non-cache-stable harness) pays.
# Usage: spend-report.sh [usage.jsonl] [days:7]
# Data: aggregate + per-model only; nothing session-identifying is printed.
set -euo pipefail
LEDGER="${1:-$HOME/.pi/openrouter-workspace-cost/usage.jsonl}"
DAYS="${2:-7}"
MCP=""
python3 - "$LEDGER" "$DAYS" <<'PYEOF'
import json, sys, os, datetime, urllib.request
ledger, days = sys.argv[1], float(sys.argv[2])
rows=[json.loads(l) for l in open(ledger) if l.strip()]
cut=datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(days=days)
ts=lambda r: datetime.datetime.fromisoformat(r["timestamp"].replace("Z","+00:00"))
win=[r for r in rows if ts(r)>=cut]
if not win: print("spend-report: no rows in window"); sys.exit(1)

# actual usage per model
per={}
for r in win:
    m=r.get("model","?"); t=r.get("tokens",{})
    d=per.setdefault(m,{"req":0,"in":0,"cache":0,"out":0,"cost":0.0})
    d["req"]+=1; d["in"]+=t.get("input",0); d["cache"]+=t.get("cacheRead",0); d["out"]+=t.get("output",0)
    d["cost"]+=r.get("costUsd",0)

# live OpenRouter prices (public endpoint, no key) for the models used + references
refs=["z-ai/glm-5.3-flash","openai/gpt-5.6-terra","anthropic/claude-4.5-sonnet","openai/gpt-5.2"]
want=set(per) | set(refs)
prices={}
try:
    api=json.load(urllib.request.urlopen("https://openrouter.ai/api/v1/models", timeout=20))
    for x in api.get("data",[]):
        if x.get("id") in want:
            p=x.get("pricing",{})
            pin=float(p.get("prompt") or 0); pout=float(p.get("completion") or 0)
            pcr=float(p.get("input_cache_read") or pin*0.1)
            prices[x["id"]]={"in":pin,"out":pout,"cache":pcr}
except Exception as e:
    print(f"(live price fetch failed: {e} — counterfactual A skipped)")

short=lambda s: s.split("/")[-1]
tot_actual=sum(d["cost"] for d in per.values())
tot_tok=sum(d["in"]+d["cache"]+d["out"] for d in per.values())
tot_cache=sum(d["cache"] for d in per.values())
print(f"WINDOW {days:.0f}d — {sum(d['req'] for d in per.values()):,} requests, {tot_tok/1e9:.2f}B billed tokens, ACTUAL ${tot_actual:.2f}")
print(f"{'model':<28}{'reqs':>6}{'in':>9}{'cacheRead':>12}{'out':>9}{'actual $':>10}")
for m,d in sorted(per.items(), key=lambda x:-x[1]["cost"]):
    print(f"{short(m):<28}{d['req']:>6,}{d['in']/1e6:>7.1f}M{d['cache']/1e6:>9.1f}M{d['out']/1e3:>7.0f}k{d['cost']:>10.2f}")
print("\nCOUNTERFACTUAL A — same tokens on other OpenRouter models:")
for ref in refs:
    if ref not in prices: continue
    p=prices[ref]; c=0.0
    for m,d in per.items():
        c+= (d["in"]+d["cache"])*p["in"] + d["out"]*p["out"]
        if m==ref: c = d["cost"]  # actual for its own tokens
    tag=" ← actual" if ref in per else ""
    print(f"  {short(ref):<26} ${c:>9.2f}{tag}")
print(f"\nCOUNTERFACTUAL B — no cache discipline (every cacheRead billed fresh):")
c=0.0
for m,d in per.items():
    p=prices.get(m)
    if p: c += d["in"]*p["in"] + d["cache"]*p["in"] + d["out"]*p["out"]
    else: c += d["cost"] * (d["in"]+d["cache"])/max(d["in"]+d["cache"]+d["out"],1) * 1.0 or 0
print(f"  ${c:.2f}  (vs ${tot_actual:.2f} actual — cache discipline saved ${c-tot_actual:.2f}, {100*(c-tot_actual)/max(c,1):.0f}% of the bill)")
PYEOF
