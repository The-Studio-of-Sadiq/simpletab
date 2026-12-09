# SimpleTab benchmark: wudc

| Operation | Median (3 runs) | Target | Max event-loop lag | Result |
|---|---:|---:|---:|---|
| draw.generate round 1 | 228.9 ms | 5000 ms | 19.5 ms | PASS |
| draw.generate round 6 | 797.5 ms | 5000 ms | 40.4 ms | PASS |
| allocation.auto | 1592.0 ms | 15000 ms | 35.2 ms | PASS |
| standings | 164.9 ms | 2000 ms | 0.0 ms | PASS |
| break.compute | 548.8 ms | 2000 ms | 0.0 ms | PASS |
| HostEngine reopen fast check | 934.2 ms | 3000 ms | 0.0 ms | PASS |

Generated: 400 teams, 500 adjudicators, 150 institutions, 100 venues.
