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
  "cut=datetime.datetime.utcnow()-datetime.timedelta(days=" + D + ")",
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
  "prime=[(s,sum(x['costUsd'] for x in v)) for s,v in sess.items() if v and 'prime' in v[-1].get('model','') and sum(x['costUsd'] for x in v)>0.5]",
  "guards=sum(1 for r in win if r.get('guardFired'))",
  "ladders=sum(1 for r in win if r.get('ladderFired'))",
  "byreq=sorted(((sum(x['costUsd'] for x in v)/len(v), s, len(v)) for s,v in sess.items()), reverse=True)[:3]",
  "print('WINDOW: last " + D + "d, %d requests, %d sessions, total $%.2f' % (len(win), len(sess), total))",
  "print('BY DAY:', ' '.join('%s:$%.2f' % (d,c) for d,c in sorted(byday.items())))",
  "print('MARATHON (>150 req): %d' % len(marathon), ' | '.join('%s:%dreq/$%.2f' % (s[-8:],n,c) for s,n,c in marathon[:5]))",
  "print('PRIME-TIER sessions >$0.50: %d' % len(prime), ' | '.join('%s:$%.2f' % (s[-8:],c) for s,c in prime[:5]))",
  "print('GUARD FIRES: %d  LADDER FIRES: %d' % (guards, ladders))",
  "print('WORST cost/request:', ' | '.join('%s:$%.4f/req x%d' % (s[-8:],c,n) for c,s,n in byreq))",
  "flash=sum(r['costUsd'] for r in win if 'flash' in r.get('model',''))",
  "print('MODEL MIX: flash $%.2f (%.0f%%) vs other $%.2f (%.0f%%)' % (flash, 100*flash/total, total-flash, 100*(total-flash)/total))",
  "props=[]",
  "if guards>0: props.append('guard fired x%d -> audit post-fire sessions for spin; consider lowering the threshold' % guards)",
  "if ladders>0: props.append('discovery-ladder x%d -> re-run graph-first discipline with the culprit session; consider a tighter raw-call cap' % ladders)",
  "if len(prime)>0: props.append('%d prime sessions >$0.50 -> enforce flash default in worker-start specs; prime only on explicit retry' % len(prime))",
  "if len(marathon)>0: props.append('%d marathon sessions -> split work blocks; write HANDOFF.md at the cap instead of pushing through' % len(marathon))",
  "if props:",
  "    print('PROPOSED RULES (approve to make permanent):')",
  "    for p in props[:3]: print('  *', p)",
].join("\n");

const r = await tools.bash({
  command: "python3 - <<'PYEOF'\n" + py + "\nPYEOF",
  timeout: 30,
});
return r;
