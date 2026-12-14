// @description Weekly ledger waste review: reads the openrouter-workspace-cost
// usage ledger and reports the cost drivers — marathon sessions, guard fires,
// model-tier violations (prime vs flash), discovery-ladder hits, and worst
// cost-per-request. Run at cost-review sessions or via Orca weekly automation.
// @requires bash
// ARGS: { days?: number (default 7), path?: string (override ledger path) }

// QuickJS-safe: no bare `process` (undefined in the sandbox); python expanduser anchors the tilde instead
const path = ARGS.path || "~/.pi/openrouter-workspace-cost/usage.jsonl";
const days = ARGS.days || 7;
const D = String(days);

const py = [
  "import json, collections, datetime, os",
  "rows=[json.loads(l) for l in open(os.path.expanduser('" + path + "')) if l.strip()]",
  "cut=datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)-datetime.timedelta(days=" + D + ")",
  "win=[r for r in rows if datetime.datetime.fromisoformat(r['timestamp'].replace('Z','+00:00')).replace(tzinfo=None)>=cut]",
  "synthetic=[r for r in win if sum(r.get('tokens',{}).values())==0]",
  "win=[r for r in win if sum(r.get('tokens',{}).values())>0]",
  "if synthetic: print('EXCLUDED synthetic rows (zero tokens): %d' % len(synthetic))",
  "if not win:",
  "    print('NO DATA for last " + D + " days at '+os.path.expanduser('" + path + "')); raise SystemExit",
  "total=sum(r['costUsd'] for r in win)",
  "byday=collections.defaultdict(float)",
  "for r in win: byday[r['timestamp'][:10]]+=r['costUsd']",
  "sess=collections.defaultdict(list)",
  "for r in win: sess[r['sessionId']].append(r)",
  "marathon=[(s,len(v),sum(x['costUsd'] for x in v)) for s,v in sess.items() if len(v)>150]",
  "al=[a.lower() for a in json.load(open(os.path.expanduser('~/.pi/agent/CONFIG-harness.json')))['modelTiers']['primeAliases']]",
  "prime=[(s,sum(x['costUsd'] for x in v)) for s,v in sess.items() if any(a in x.get('model','').lower() for x in v for a in al) and sum(x['costUsd'] for x in v)>0.5]",
  "guards=sum(1 for r in win if r.get('guardFired'))",
  "ladders=sum(1 for r in win if r.get('ladderFired'))",
  "byreq=sorted(((sum(x['costUsd'] for x in v)/len(v), s, len(v)) for s,v in sess.items()), reverse=True)[:3]",
  "print('WINDOW: last " + D + "d, %d requests, %d sessions, total $%.2f' % (len(win), len(sess), total))",
  "print('BY DAY:', ' '.join('%s:$%.2f' % (d,c) for d,c in sorted(byday.items())))",
  "print('MARATHON (>150 req): %d' % len(marathon), ' | '.join('%s:%dreq/$%.2f' % (s[-8:],n,c) for s,n,c in marathon[:5]))",
  "print('PRIME-TIER sessions >$0.50: %d' % len(prime), ' | '.join('%s:$%.2f' % (s[-8:],c) for s,c in prime[:5]))",
  "print('GUARD FIRES: %d  LADDER FIRES: %d' % (guards, ladders))",
  "print('WORST cost/request:', ' | '.join('%s:$%.4f/req x%d' % (s[-8:],c,n) for c,s,n in byreq))",,
  "fired=[(s, sum(x['costUsd'] for x in v), max(x.get('costAtFire') or 0 for x in v if x.get('guardFired'))) for s,v in sess.items() if any(x.get('guardFired') for x in v)]",
  "churn=[(s, tot-cf) for s,tot,cf in fired if cf>0]",
  "import statistics as _st",
  "print('POST-FIRE CHURN: %d fired sessions, median $%.2f, total $%.2f, stopped-promptly %d/%d' % (len(churn), _st.median([c for _,c in churn]) if churn else 0, sum(c for _,c in churn), sum(1 for _,c in churn if c<0.05), len(churn)))",
  "print('  worst churn:', ' | '.join('%s:$%.2f' % (s[-8:],c) for s,c in sorted(churn,key=lambda x:-x[1])[:4]))",
  "checkpoint=sum(1 for s,v in sess.items() if any('checkpoint' in (x.get('reason') or '') or x.get('ctxHard') or x.get('ctxSoft') for x in v))",
  "print('CONTEXT-BUDGET/STEER deliveries this window: guard-steers recorded in decision store - see steer-errors.log for failures')",
  "flash=sum(r['costUsd'] for r in win if 'flash' in r.get('model',''))",
  "print('MODEL MIX: flash $%.2f (%.0f%%) vs other $%.2f (%.0f%%)' % (flash, 100*flash/total, total-flash, 100*(total-flash)/total))",
  "oth=collections.defaultdict(float)",
  "for r in win:",
  "    if 'flash' not in r.get('model',''): oth[r.get('model','?')]+=r['costUsd']",
  "print('NON-FLASH by model:', ' | '.join('%s:$%.2f' % (m,c) for m,c in sorted(oth.items(),key=lambda x:-x[1])[:4]), '(user-selected models allowed; prime = CONFIG primeAliases)')",
  "import statistics as _s2",
  "hp=os.path.expanduser('~/.pi/agent/evals/audit-history.jsonl')",
  "prevrows=[json.loads(l) for l in open(hp) if l.strip()] if os.path.exists(hp) else []",
  "wk='%d-W%02d' % datetime.date.today().isocalendar()[:2]",
  "medc=_s2.median([c for _,c in churn]) if churn else 0.0",
  "lshare=ladders/float(len(win))",
  "row={'week':wk,'days':" + D + ",'requests':len(win),'sessions':len(sess),'totalUsd':round(total,2),'medianChurnUsd':round(medc,3),'stoppedPromptly':sum(1 for _,c in churn if c<0.05),'firedSessions':len(churn),'guards':guards,'ladders':ladders,'ladderShare':round(lshare,4),'nonFlashShare':round((total-flash)/total,3)}",
  "prior=[r for r in prevrows if r.get('week')!=wk]",
  "last=prior[-1] if prior else None",
  "r1=medc>0.5 and last is not None and last.get('medianChurnUsd',0)>0.5",
  "r2=lshare>0.10 and last is not None and last.get('ladderShare',0)>0.10",
  "print('RULE CHECKS (%d prior weekly audits in audit-history): R1 median churn $%.2f (prev %s) -> %s | R2 ladder share %.1f%% (prev %s) -> %s' % (len(prior), medc, ('$%.2f' % last['medianChurnUsd']) if last else 'n/a', 'ACT: lower guard thresholds one notch' if r1 else 'HOLD', 100*lshare, ('%.1f%%' % (100*last['ladderShare'])) if last else 'n/a', 'ACT: revisit raw-call cap' if r2 else 'HOLD'))",
  "if last: print('TREND vs %s: spend $%.2f -> $%.2f | stopped-promptly %d/%d -> %d/%d | non-flash %.0f%% -> %.0f%%' % (last['week'], last['totalUsd'], total, last['stoppedPromptly'], last['firedSessions'], row['stoppedPromptly'], row['firedSessions'], 100*last['nonFlashShare'], 100*row['nonFlashShare']))",
  "if " + D + "==7:",
  "    f=open(hp,'w')",
  "    for r_ in prior+[row]: f.write(json.dumps(r_)+chr(10))",
  "    f.close()",
  "props=[]",
  "if guards>0: props.append('guard fired x%d -> churn KPI above; lower thresholds one notch ONLY if median post-fire churn >$0.50 for 2 consecutive audits (R1, validated 2026-12-07)' % guards)",
  "if ladders>0: props.append('discovery-ladder x%d -> graph-first coaching via delivered steers (REJECTED: tighter raw-call cap, ladder share must exceed 10%% for 2 audits before revisiting - R2 verdict 2026-12-07)' % ladders)",
  "if len(prime)>0: props.append('%d prime sessions >$0.50 -> enforce flash default in worker-start specs; prime only on explicit retry' % len(prime))",
  "if len(marathon)>0: props.append('%d marathon sessions -> ADOPTED: checkpoint at the cap (HANDOFF.md + chain, auto-resume) instead of pushing through - context budget soft 250k / hard 400k (R3, 2026-12-07)' % len(marathon))",
  "if props:",
  "    print('PROPOSED RULES (approve to make permanent):')",
  "    for p in props[:3]: print('  *', p)",
].join("\n");

const r = await tools.bash({
  command: "python3 - <<'PYEOF'\n" + py + "\nPYEOF",
  timeout: 30,
});
await tools.bash({ command: "mkdir -p /Users/stanchito/.pi/agent/audit-reports" });
try {
  const report = (typeof r === 'object' && r !== null) ? (r.output ?? JSON.stringify(r)) : String(r);
  const { writeFileSync } = await import("node:fs");
  writeFileSync("/Users/stanchito/.pi/agent/audit-reports/ledger-audit-" + new Date().toISOString().slice(0,10) + ".txt", report);
} catch (e) { /* report file is best-effort */ }
return r;
