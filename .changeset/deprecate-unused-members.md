---
"@leptoquark1/openage-pfadfinder": patch
---

Mark public members the library does not use as `@deprecated`: the search fields and `generateBacktrace()` of `PortalNode`, `FlowField.constructorFromIntegration()`, both `resetDynamicFlags()`, the per-field accessors of `FieldCache`, `makeCacheKey()`, and the exports `BinaryHeap` and `bresenhamLine`. Version 3.0 removes them.
