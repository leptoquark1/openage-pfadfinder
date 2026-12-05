---
'@leptoquark1/openage-pfadfinder-crowd': minor
---

Agents keep their radius of clearance from corners instead of catching on them.

- `FlowRouteGuidance` and `PathGuidance` test straight sight with the agent's body, swept from its actual position, instead of a line between cell centers. This applies to the shortcut to an own target, to the look-ahead along the flow, and to skipping waypoints. Where the flow jumps straight to the goal but the body would catch a corner, `FlowRouteGuidance` follows the flow direction of the agent's cell. `PathGuidance` still heads for its current waypoint without the sweep; the pathfinder chooses these waypoints with the cell-center test.
- New `isSweepClear()`: tests whether a circle moving straight keeps its radius of clearance from the blocked cells it passes.
- `OrcaSolver` can add obstacle lines for blocked cells near the agent. The new option `obstacleTimeHorizon` sets how long collisions with them are avoided. The default 0 keeps them off, as before: they keep agents off corners but jam crowds in narrow passages.
- Requires `@leptoquark1/openage-pfadfinder` 2.2.0 or later for `FlowRoute.nextAlongFlow()`.
