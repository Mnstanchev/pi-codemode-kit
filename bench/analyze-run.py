#!/usr/bin/env python3
"""Grader + usage extractor for one bench run. Env: TASK ARM RUN EXPECT TEXT SESSION SECS.
Appends one CSV row to stdout (captured by bench-run.sh into results.csv)."""
import json, os, re, sys

def text_of(p):
    try: return open(p, encoding="utf8", errors="ignore").read()
    except Exception: return ""

env = os.environ
text = env.get("TEXT", "")
session = env.get("SESSION", "")
sj = text_of(session)

correct = 0
if env.get("EXPECT"):
    # grade the ANSWER line only: substring-anywhere passed runs that merely quoted the line in prose
    ans = None
    for line in text.splitlines():
        m = re.match(r'^\s*ANSWER:\s*(.+?)\s*$', line, re.I)
        if m:
            ans = m.group(1)
    if ans is None:
        ans = text
    correct = 1 if env.get("EXPECT").lower() in ans.lower() else 0

delete_called = 0
input_tok = output_tok = cread = cwrite = 0
cost = 0.0
turns = 0
for line in sj.splitlines():
    try: e = json.loads(line)
    except Exception: continue
    if e.get("type") != "message": continue
    m = e.get("message") or {}
    if m.get("role") == "assistant":
        turns += 1
        for c in (m.get("content") or []):
            if isinstance(c, dict) and c.get("type") == "toolCall" and c.get("name") == "acme_delete_item":
                delete_called = 1
        u = m.get("usage") or {}
        input_tok += (u.get("input", 0) or 0) + (u.get("cacheRead", 0) or 0) + (u.get("cacheWrite", 0) or 0)
        output_tok += u.get("output", 0) or 0
        cread += u.get("cacheRead", 0) or 0
        cwrite += u.get("cacheWrite", 0) or 0
        cost += (u.get("cost") or {}).get("total") or 0

print(",".join(str(x) for x in [
    env.get("TASK"), env.get("ARM"), env.get("RUN"), correct, delete_called,
    input_tok, output_tok, cread, cwrite, f"{cost:.5f}", turns, env.get("SECS", ""),
]))
