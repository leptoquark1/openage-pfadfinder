---
"@leptoquark1/openage-pfadfinder-crowd": minor
---

On a grid with `portalCosts: 'terrain'`, `DensityCostModel` also changes which sectors new routes pass, so a crowd spreads over bottlenecks in different sectors. With the default distance costs nothing changes. A snapshot of a grid with terrain costs needs a grid with the same option.

Requires `@leptoquark1/openage-pfadfinder` 2.3.0 or later for `Grid.refreshPortalCosts()`.
