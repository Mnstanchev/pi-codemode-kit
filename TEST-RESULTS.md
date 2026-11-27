# Test results — Code Mode system (2026-11-27, session 3)

## Battery 1 — stress & variance (in-session codemode, 21.8s)
- PASS 15-server parallel discovery (595ms, 200+ tools cataloged)
- PASS resilience: 3/5 failing targets — allSettled collects, no crash
- PASS big-payload: 12-group graph filtered to 3-field summary before return
- PASS variance: evidence-chain ×3, kept-out >90% every run

## Battery 2 — sandbox edges (1.0s)
- PASS store: exactly-at-262,144-limit accepted; over-limit → RangeError
- PASS store state isolation: over-limit write absent, exact write present
- PASS uncaught child error: partial output kept + tool error text carried
- PASS classifier round-trip (credential-backed, p=0.96 urgent)
- PASS discovery: all 15 namespaces return tool arrays, 200+ tools total

## Battery 3 — real stress (11.1s)
- PASS **22/22 nested tool calls across 8+ servers in parallel** (6 graph searches, postgres profiles, 3 SSH uptimes, inspo, awwwards, projects, 8 discovery lookups)
- PASS bash shape normalization (string/object variance handled)
- PASS timeout cap documented + verified (prior 120s hard-kill)

## Improved numbers (full battery)
| Test | payload in | summary out | kept out |
|---|---|---|---|
| evidence-chain | 2,769 | 92 | **96.7%** |
| fleet-ping | 3,314 | 28 | **99.2%** |
| ns-brief-prefetch | 54 | 12 | 77.8% |
| **battery total** | **6,137** | **132** | **97.8%** |

Range across all measured runs: 73–99% per bulk script. Landing stat updated to match.
