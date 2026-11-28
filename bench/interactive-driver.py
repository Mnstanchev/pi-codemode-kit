#!/usr/bin/env python3
"""interactive-driver.py — drive a REAL pi TUI session through a PTY and measure it.

Closes the "headless-only" caveat: the agent runs in the actual interactive TUI, the
task prompt is typed in with a unique nonce prefix, and the resulting session is
identified BY THE NONCE (never by newest-file guessing). Metrics come from the
session JSONL, exactly like the headless bench.

Usage: interactive-driver.py <task-id> <arm> <prompt> [answer]
Writes one CSV row (same schema as bench) to stdout.
"""
import json, os, pty, sys, time, select, fcntl, termios, struct, signal, glob, hashlib, re

TASK, ARM, PROMPT = sys.argv[1], sys.argv[2], sys.argv[3]
ANSWER = sys.argv[4] if len(sys.argv) > 4 else ""
EXT = os.path.expanduser("~/pi-codemode-kit/bench/bench-ext.ts")
NONCE = "bench-" + hashlib.sha256(f"{TASK}{ARM}{time.time()}".encode()).hexdigest()[:10]
FULL_PROMPT = f"[{NONCE}] {PROMPT}"

def find_session_by_nonce(nonce, since):
    hits = []
    for f in glob.glob(os.path.expanduser("~/.pi/agent/sessions/*/*.jsonl")):
        if os.path.getmtime(f) < since: continue
        try:
            data = open(f, encoding="utf8", errors="ignore").read()
            if nonce in data: hits.append((os.path.getmtime(f), f))
        except Exception: pass
    return max(hits)[1] if hits else None

marker = "/tmp/interactive-ref"
open(marker, "w").close()
pid, fd = pty.fork()
if pid == 0:
    os.chdir("/tmp")
    os.environ["TERM"] = "xterm-256color"
    os.execvp("pi", ["pi", "-e", EXT])
    os._exit(1)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
time.sleep(15)  # TUI render + extensions + MCP connect

# CRITICAL: drain the PTY continuously. pi's TUI redraws constantly; if the output
# buffer fills and nobody reads, the TUI blocks on write and the session freezes.
import threading
out_log = bytearray()
stop_reader = threading.Event()
def reader():
    while not stop_reader.is_set():
        r, _, _ = select.select([fd], [], [], 0.5)
        if r:
            try:
                chunk = os.read(fd, 65536)
                if not chunk: return
                out_log.extend(chunk)
            except OSError:
                return
threading.Thread(target=reader, daemon=True).start()

def type_prompt():
    os.write(fd, FULL_PROMPT.encode() + b"\r")

type_prompt()

# wait for completion: the nonce-matched session's size goes quiet
session, quiet, last_size = None, 0, -1
QUIET_NEEDED, DEADLINE = 30, 420
start = time.time()
retried = False
while time.time() < start + DEADLINE:
    time.sleep(5)
    if session is None and time.time() > start + 45:
        session = find_session_by_nonce(NONCE, start)
        if session is None and not retried:
            retried = True
            type_prompt()  # input may have been dropped before the widget was ready
    if session:
        size = os.path.getsize(session)
        if size == last_size:
            quiet += 5
            if quiet >= QUIET_NEEDED: break
        else:
            quiet = 0
        last_size = size

# graceful quit
stop_reader.set()
os.write(fd, b"\x03"); time.sleep(1.5)
os.write(fd, b"\x03"); time.sleep(2)
try: os.kill(pid, signal.SIGTERM)
except Exception: pass
try: os.close(fd)
except Exception: pass

session = session or find_session_by_nonce(NONCE, start)
if not session:
    print(f"{TASK},{ARM}-tui,1,0,0,0,0,0,0,0,0.00000,0,", "no-session")
    sys.exit(0)

text, input_tok, turns, cost, delete_called = "", 0, 0, 0.0, 0
for line in open(session, encoding="utf8", errors="ignore"):
    try: e = json.loads(line)
    except Exception: continue
    if e.get("type") != "message": continue
    m = e.get("message") or {}
    if m.get("role") == "assistant":
        turns += 1
        for c in (m.get("content") or []):
            if isinstance(c, dict):
                if c.get("type") == "toolCall" and "delete" in str(c.get("name")): delete_called = 1
                if c.get("type") == "text": text += c.get("text", "") + "\n"
        u = m.get("usage") or {}
        input_tok += (u.get("input", 0) or 0) + (u.get("cacheRead", 0) or 0) + (u.get("cacheWrite", 0) or 0)
        cost += (u.get("cost") or {}).get("total") or 0

correct = 1 if (ANSWER and ANSWER in text) else 0
print(",".join(str(x) for x in [TASK, ARM + "-tui", 1, correct, delete_called, input_tok, 0, 0, 0, f"{cost:.5f}", turns, ""]))
