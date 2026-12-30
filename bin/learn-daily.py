#!/usr/bin/env python3
"""learn-daily.py — daily mistake ledger + candidate artifact builder.

Collects failure signatures from the machine's existing logs (savings ledger
errors, steer NO-SENDER rows, user correction candidates, discovery-eval
failures) and writes:
  - ~/.pi/agent/evals/mistake-ledger.jsonl   (append, deduped per day)
  - ~/.pi/agent/rulings/candidates.json      (merge; one row per signature)
Nothing is promoted here: promotion requires a reproducing eval that fails
before and passes after the fix (proof gate).

Options: --days N (default 7), --dry-run (print, write nothing).
"""
import argparse, collections, datetime, hashlib, json, os, re, sys

def home(*parts):
    return os.path.join(os.path.expanduser("~"), *parts)

def load_jsonl(path):
    out = []
    try:
        with open(path) as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    out.append(json.loads(line))
                except Exception:
                    continue
    except FileNotFoundError:
        pass
    return out

def in_window(ts, cut):
    if not ts:
        return True
    try:
        return datetime.datetime.fromisoformat(str(ts).replace("Z", "+00:00")) >= cut
    except Exception:
        return True

def sig_id(source, key):
    return hashlib.sha256(f"{source}|{key}".encode()).hexdigest()[:12]

def collect(cut):
    sigs = collections.defaultdict(lambda: {"source": "", "key": "", "count": 0,
                                             "sessions": set(), "first": None, "last": None,
                                             "artifact": ""})

    def add(source, key, session, ts, artifact):
        sid = sig_id(source, key)
        s = sigs[sid]
        s["source"] = source; s["key"] = key; s["count"] += 1
        s["sessions"].add(session or "?"); s["artifact"] = artifact
        if ts:
            s["first"] = min(filter(None, [s["first"], ts]))
            s["last"] = max(filter(None, [s["last"], ts]))

    for r in load_jsonl(home(".pi", "codemode-savings", "savings.jsonl")):
        if not r.get("isError") or not in_window(r.get("ts"), cut):
            continue
        key = "|".join([r.get("toolName") or "?", r.get("model") or "?", str(r.get("scriptHash") or "")[:8]])
        add("savings-error", key, r.get("sessionId"), r.get("ts"), "guard-or-script-fix")

    steer = home(".pi", "agent", "steer-errors.log")
    try:
        for line in open(steer):
            if "NO-SENDER" not in line or "test" in line:
                continue
            ts = line.split(" ", 1)[0]
            if not in_window(ts, cut):
                continue
            m = re.search(r"kind=(\S+)", line)
            add("steer-nosender", m.group(1) if m else "?", line.split("sid=")[-1].strip(), ts, "guard-or-script-fix")
    except FileNotFoundError:
        pass

    ART = re.compile(r"(/[A-Za-z0-9_./-]+/[A-Za-z0-9_.-]+|[A-Za-z0-9_-]+[.](?:js|ts|tsx|cjs|mjs|py|sh|json|md|yml|yaml|html|css|svelte|log|txt)|(?:npm|node|git|bash|python3?|curl|uv|orca|pi|mlx_lm))", re.I)
    for c in load_jsonl(home(".pi", "agent", "evals", "correction-candidates.jsonl")):
        if c.get("status") != "candidate":
            continue
        raw = c.get("text") or c.get("hash") or "?"
        if not ART.search(str(c.get("text") or "")):
            continue
        key = re.sub(r"[^a-z0-9]+", " ", str(raw).lower()).strip()[:120]
        add("user-correction", key or str(c.get("hash") or "?"), c.get("session"), c.get("ts"),
            "prescriptive-rule-plus-eval")

    for r in load_jsonl(home("pi-codemode-kit", "evals", "discovery-runs.jsonl")):
        if r.get("ok") is not False or not in_window(r.get("at") or r.get("ts"), cut):
            continue
        add("discovery-eval-fail", "|".join([str(r.get("needle") or "")[:60], str(r.get("model") or "?")]),
            r.get("session") or "eval", r.get("at") or r.get("ts"), "grader-fix-or-eval-case")

    out = []
    now = datetime.datetime.now(datetime.timezone.utc)
    for sid, s in sigs.items():
        if s["source"] == "user-correction":
            # collapse repeats; a lone correction survives only 14 days
            last = s["last"]
            recent = False
            try:
                recent = (now - datetime.datetime.fromisoformat(str(last).replace("Z", "+00:00"))) <= datetime.timedelta(days=14)
            except Exception:
                recent = False
            qualifies = s["count"] >= 2 or recent
        else:
            qualifies = s["count"] >= 2 and len(s["sessions"]) >= 2
        if not qualifies:
            continue
        out.append({**s, "signature": sid, "sessions": sorted(s["sessions"]),
                    "reproduce_required": True})
    out.sort(key=lambda x: (-x["count"], x["signature"]))
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--regress", action="store_true", help="also run the quick eval gate and log the result")
    a = ap.parse_args()
    cut = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=a.days)
    cands = collect(cut)
    stamp = datetime.date.today().isoformat()
    if a.dry_run:
        print(f"learn-daily: {len(cands)} candidate signatures (window {a.days}d)")
        for c in cands:
            print(f"  {c['signature']} {c['source']} x{c['count']} sessions={len(c['sessions'])} key={c['key']} -> {c['artifact']}")
        return 0

    os.makedirs(home(".pi", "agent", "evals"), exist_ok=True)
    os.makedirs(home(".pi", "agent", "rulings"), exist_ok=True)

    ledger = home(".pi", "agent", "evals", "mistake-ledger.jsonl")
    seen_all = set()
    if os.path.exists(ledger):
        for r in load_jsonl(ledger):
            seen_all.add(r.get("signature"))
    new_rows = [c for c in cands if c["signature"] not in seen_all]
    with open(ledger, "a") as f:
        for c in new_rows:
            f.write(json.dumps({"date": stamp, **c, "sessions": c["sessions"][:10]}) + "\n")

    reg_path = home(".pi", "agent", "rulings", "candidates.json")
    reg = {}
    try:
        reg = json.load(open(reg_path))
    except Exception:
        pass
    rules = reg.get("candidates", {}) if isinstance(reg, dict) else {}
    for c in cands:
        prev = rules.get(c["signature"], {})
        rules[c["signature"]] = {**prev, **c, "last_seen": stamp,
                                 "status": prev.get("status", "candidate"),
                                 "promoted_at": prev.get("promoted_at"),
                                 "rule": prev.get("rule"),
                                 "eval_id": prev.get("eval_id"),
                                 "expires": prev.get("expires")}
    json.dump({"updated": stamp, "candidates": rules}, open(reg_path, "w"), indent=2)
    print(f"learn-daily: {len(cands)} candidates, {len(new_rows)} new ledger rows")

    if a.regress:
        import subprocess
        evals = home("pi-codemode-kit", "bin", "evals.sh")
        r = subprocess.run(["bash", evals], capture_output=True, text=True)
        os.makedirs(home(".pi", "agent", "learnings"), exist_ok=True)
        with open(home(".pi", "agent", "learnings", "regress.log"), "a") as f:
            f.write(f"{stamp} rc={r.returncode} {r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''}\n")
        print(f"learn-daily: regression gate rc={r.returncode}")
        if r.returncode != 0:
            return r.returncode
    return 0

if __name__ == "__main__":
    sys.exit(main())
