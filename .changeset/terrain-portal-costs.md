---
"@leptoquark1/openage-pfadfinder": minor
---

New grid option `portalCosts: 'terrain'` for `new Grid()` and `buildGrid()`: routes choose their sectors by the terrain cost between portals instead of the distance, so they avoid expensive sectors. The default `'distance'` keeps today's routes. With `firstLegCosts: 'distance'`, a `PathRequest` counts the way to the first portal as distance.

`Grid.refreshPortalCosts()` updates these costs after a cost field was written directly. `Grid.getPortalCosts()` returns the option.
