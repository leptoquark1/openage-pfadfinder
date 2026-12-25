---
"@leptoquark1/openage-pfadfinder": patch
"@leptoquark1/openage-pfadfinder-crowd": patch
---

The package no longer contains source maps. They referred to TypeScript sources that were never part of the package, and they made up 40 to 45 % of its unpacked size.
