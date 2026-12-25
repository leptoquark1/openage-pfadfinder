---
"@leptoquark1/openage-pfadfinder-crowd": patch
---

`CrowdSimulation.applyTerrain()` throws a `RangeError` for costs that are not integers from 0 to 255 and for coordinates that are not integers, before it changes any cell. Such costs used to be stored wrapped (300 as 44) and could leave the base costs of `DensityCostModel` out of step with the grid.
