---
"@leptoquark1/openage-pfadfinder-crowd": minor
---

Snapshots identify components by a stable `kind` instead of the class name, which minifiers change. A snapshot can now be restored in another build of the same application. Custom components can set `kind` themselves; without one, the class name still counts. Snapshots taken in builds that keep class names stay valid.
