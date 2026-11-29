// @description Web research fan-out via the Staging oss-web stack (SearXNG :8080 + Firecrawl :3002, runs through oss-web CLI). Fetches N URLs tightly and runs M gap-searches in ONE shell call, returns only distilled high-signal lines. Replaces @ollama/pi-web-search (removed 2026-11-29). ARGS: {fetches:[url,...], fetchChars?, searches:[query,...], resultsPerSearch?, keepTokens?}
// @requires ctx_execute:*
const urls = ARGS.fetches || [];
const searches = ARGS.searches || [];
if (!urls.length && !searches.length) return "ARGS needs fetches[] and/or searches[]";

const fetchChars = ARGS.fetchChars || 3500;
const perSearch = ARGS.resultsPerSearch || 3;
const q = s => s.replace(/"/g, '\\"');

const parts = [];
urls.forEach((u, i) => parts.push(`echo "@@F${i} ${q(u)}"; ~/pi-codemode-kit/bin/oss-web fetch ${q(u)} ${fetchChars}`));
searches.forEach((s, i) => parts.push(`echo "@@S${i} ${q(s)}"; ~/pi-codemode-kit/bin/oss-web search ${q(s)} ${perSearch} | head -${perSearch * 4}`));

const out = String(await tools.ctx_execute({
  language: "shell",
  timeoutMs: 240000,
  code: parts.join("\n")
}));

// keep only high-signal lines: section markers + lines mentioning cost/token keywords
const keep = out.split("\n").filter(l =>
  /^@@/.test(l) ||
  /token|cost|\d+%|cache|skill|prompt|context|tool schema|recommend|best practice|2026/i.test(l)
).join("\n");
return keep.slice(0, ARGS.keepTokens ? ARGS.keepTokens * 4 : 14000);
