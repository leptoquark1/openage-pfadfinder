---
"@leptoquark1/openage-pfadfinder": minor
---

Invalid input throws a `RangeError` instead of giving wrong results:

- `Grid.updateCosts()` rejects costs that are not integers from 0 to 255 and coordinates that are not integers, before it changes any cell. A cost of 300 used to be stored as 44.
- `Pathfinder.getPath()` and `getFlowRoute()` reject fractional coordinates, which used to give no route. Convert positions with `Math.floor()` first.
- `buildGrid()` rejects sector sizes that are not positive integers.
- `new Grid()` and `addSector()` reject sectors that do not come row by row.

Sectors with ids of their own (not `x + y * width`) now get the same routes as numbered ones: `getSectorPosition()` and the portal search use the position of the sector instead of deriving it from the id.
