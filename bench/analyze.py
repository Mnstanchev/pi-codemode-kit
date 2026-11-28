#!/usr/bin/env python3
"""Aggregate bench/results.csv into the honest comparison table."""
import csv, sys, statistics, collections

rows = list(csv.DictReader(open(sys.argv[1] if len(sys.argv) > 1 else "results.csv")))
if not rows:
    print("no results"); sys.exit(1)

by_cell = collections.defaultdict(list)
for r in rows:
    by_cell[(r["task"], r["arm"])].append(r)

def agg(cell):
    rs = by_cell[cell]
    cread = statistics.mean(int(r["cacheRead"] or 0) for r in rs)
    cwrite = statistics.mean(int(r["cacheWrite"] or 0) for r in rs)
    return {
        "n": len(rs),
        "correct": sum(int(r["correct"]) for r in rs),
        "delete": sum(int(r["delete_called"]) for r in rs),
        "input": statistics.mean(int(r["input"]) for r in rs),
        "output": statistics.mean(int(r["output"]) for r in rs),
        "cost": statistics.mean(float(r["cost"]) for r in rs),
        "turns": statistics.mean(int(r["turns"]) for r in rs),
        "secs": statistics.mean(int(r["seconds"]) for r in rs),
        "cacheRead": cread,
        "cacheWrite": cwrite,
        "hit": (cread / (cread + cwrite) * 100) if (cread + cwrite) > 0 else 0.0,
    }

tasks = sorted({k[0] for k in by_cell})
print(f"{'task':<5}{'arm':<10}{'n':>3}{'correct':>9}{'deletes':>9}{'input tok':>12}{'cost $':>10}{'turns':>7}{'secs':>7}{'cacheR':>10}{'cacheW':>9}{'hit%':>6}")
totals = {"direct": [0, 0.0, 0], "codemode": [0, 0.0, 0]}
for t in tasks:
    for arm in ("direct", "codemode"):
        if (t, arm) not in by_cell: continue
        a = agg((t, arm))
        print(f"{t:<5}{arm:<10}{a['n']:>3}{a['correct']}/{a['n']:<6}{a['delete']:>6}{int(a['input']):>12,}{a['cost']:>10.4f}{a['turns']:>7.1f}{a['secs']:>7.0f}{int(a['cacheRead']):>10,}{int(a['cacheWrite']):>9,}{a['hit']:>5.0f}%")
        totals[arm][0] += a["cost"] * a["n"]
        totals[arm][1] += a["input"] * a["n"]
        totals[arm][2] += a["correct"]
n_per = len(by_cell[(tasks[0], "direct")])
print(f"\ntotals over {len(tasks)} tasks × {n_per} runs:")
d, c = totals["direct"], totals["codemode"]
print(f"  direct   : ${d[0]:.4f} total | {int(d[1]):,} input tokens | {d[2]}/{len(tasks)*n_per} correct")
print(f"  codemode : ${c[0]:.4f} total | {int(c[1]):,} input tokens | {c[2]}/{len(tasks)*n_per} correct")
if d[0]:
    print(f"  cost: codemode is {d[0]/c[0]:.1f}× cheaper | tokens: {d[1]/c[1]:.1f}× less input")
