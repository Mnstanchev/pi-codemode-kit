// @description Grounded web fact: search oss-web (SearXNG, Staging stack), fetch
// the top result with Firecrawl, store the text via ctx_index, and return ONLY
// a short quote + URL + stored-source name. Anti-hallucination rule: claims
// citing the web must come from the stored ctx_index source (ctx_search can
// re-find it verbatim), never from model memory of a snippet. ARGS:
// { query: "<search>", fetchIndex?: 1 (default), maxChars?: 6000 }
// @tools: ctx_execute (curl to SearXNG + Firecrawl), ctx_index
const query = ARGS.query;
if (!query) return "research-fact: no query";
const maxChars = ARGS.maxChars || 6000;
const search = await tools.ctx_execute({
  language: "shell",
  code: `curl -s --max-time 15 "http://127.0.0.1:8080/search?format=json&q=${encodeURIComponent(query).replace(/'/g, "%27")}" | python3 -c "import json,sys;rs=json.load(sys.stdin)['results'][:5];[print(r.get('url',''),'|',(r.get('title') or '')[:80]) for r in rs]"`,
  timeoutMs: 30000,
});
const s = String(search);
const first = s.split("\n").find(l => l.includes("http")) || "";
const url = (first.match(/(https?:\/\/\S+)/) || [])[1];
if (!url) return `research-fact: no results for "${query}" — raw: ${s.slice(0, 200)}`;
let quote = `(fetch skipped) ${first}`;
if (ARGS.fetchIndex !== 0) {
  const page = await tools.ctx_execute({
    language: "shell",
    code: `curl -s --max-time 40 -X POST http://127.0.0.1:3002/v1/scrape -H 'Content-Type: application/json' -d ${JSON.stringify(JSON.stringify({ url, formats: ["markdown"] }))} | python3 -c "import json,sys;d=json.load(sys.stdin);print((d.get('data',{}).get('markdown') or '')[:${maxChars}])"`,
    intent: `page text for ${url}`,
    timeoutMs: 60000,
  });
  quote = String(page).slice(0, maxChars);
  if (quote.length > 50) await tools.ctx_index({ url, source: `research:${query.slice(0, 40)}` });
}
return { url, stored: quote.length > 50 ? "ctx_index" : "not stored", excerpt: quote.slice(0, 500) };
