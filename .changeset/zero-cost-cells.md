---
"@leptoquark1/openage-pfadfinder": patch
---

Cells with a cost of `0` count as `COST_MIN` for integrated costs and line of sight. Neighboring zero-cost cells used to get equal integrated costs, so `FlowRoute.next()` could alternate between two cells forever and `getPath()` returned `NOT_FOUND` for reachable targets. Routes on maps without zero-cost cells stay the same.
