# Fetching web pages when `web_fetch` returns HTTP 410

`web_fetch` (Firecrawl tool) fails with 410 because the self-hosted Firecrawl on Staging removed `/v1`.
Use the local API directly — `/v2/scrape`:

```bash
curl -s -m 45 -X POST http://127.0.0.1:3002/v2/scrape \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com","formats":["markdown"],"onlyMainContent":true}' \
| python3 -c "import json,sys;d=json.load(sys.stdin);m=(d.get('data') or {}).get('markdown','') or '';open('/tmp/fc_page.md','w').write(m);print('LEN',len(m))"
```

Then grep `/tmp/fc_page.md` — never print the whole page.

- Port: `firecrawl-api` is published on `127.0.0.1:3002` (`docker --context Staging ps`).
- No API key needed on this instance.
- 410 body names the replacement endpoint: `ENDPOINT_REMOVED` → `/v2/scrape`.
- Budget: one scrape ≈ 8-45 s. Keep `-m 45` and at most ~2 scrapes per `ctx_execute` (120 s held-turn guard).
- Batch several searches instead: `web_search` works fine; only fetching needs this.
