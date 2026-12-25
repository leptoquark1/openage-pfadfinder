# @leptoquark1/openage-pfadfinder-crowd

## 1.2.0

### Minor Changes

- 345ec23: On a grid with `portalCosts: 'terrain'`, `DensityCostModel` also changes which sectors new routes pass, so a crowd spreads over bottlenecks in different sectors. With the default distance costs nothing changes. A snapshot of a grid with terrain costs needs a grid with the same option.
  
  Requires `@leptoquark1/openage-pfadfinder` 2.3.0 or later for `Grid.refreshPortalCosts()`.
- ab4fb03: Snapshots identify components by a stable `kind` instead of the class name, which minifiers change. A snapshot can now be restored in another build of the same application. Custom components can set `kind` themselves; without one, the class name still counts. Snapshots taken in builds that keep class names stay valid.

### Patch Changes

- 3f78d25: The package no longer contains source maps. They referred to TypeScript sources that were never part of the package, and they made up 40 to 45 % of its unpacked size.
- 1b5090c: `CrowdSimulation.applyTerrain()` throws a `RangeError` for costs that are not integers from 0 to 255 and for coordinates that are not integers, before it changes any cell. Such costs used to be stored wrapped (300 as 44) and could leave the base costs of `DensityCostModel` out of step with the grid.
- Updated dependencies [0a31ef3]
- Updated dependencies [3f78d25]
- Updated dependencies [3f913e5]
- Updated dependencies [5a72020]
- Updated dependencies [c398233]
  - @leptoquark1/openage-pfadfinder@2.3.0

## 1.1.0

### Minor Changes

- 37a019d: Agents keep their radius of clearance from corners instead of catching on them.
  
  - `FlowRouteGuidance` and `PathGuidance` test straight sight with the agent's body, swept from its actual position, instead of a line between cell centers. This applies to the shortcut to an own target, to the look-ahead along the flow, and to skipping waypoints. Where the flow jumps straight to the goal but the body would catch a corner, `FlowRouteGuidance` follows the flow direction of the agent's cell. `PathGuidance` still heads for its current waypoint without the sweep; the pathfinder chooses these waypoints with the cell-center test.
  - New `isSweepClear()`: tests whether a circle moving straight keeps its radius of clearance from the blocked cells it passes.
  - `OrcaSolver` can add obstacle lines for blocked cells near the agent. The new option `obstacleTimeHorizon` sets how long collisions with them are avoided. The default 0 keeps them off, as before: they keep agents off corners but jam crowds in narrow passages.
  - Requires `@leptoquark1/openage-pfadfinder` 2.2.0 or later for `FlowRoute.nextAlongFlow()`.

### Patch Changes

- Updated dependencies [6b6f4e9]
  - @leptoquark1/openage-pfadfinder@2.2.0

## 1.0.0

### Major Changes

- 7e16954: First release of the crowd plugin. `CrowdSimulation` moves agents along the pathfinder's routes in fixed timesteps, with collision avoidance, lane formation by the side rule, wall collision and deterministic overlap resolution.
  
  - Guidance: shared flow fields per group (`FlowRouteGuidance`) or a path of their own per agent (`PathGuidance`).
  - Velocity solvers: `SocialForceSolver` (goal force plus `PowerLawAvoidance` and `Separation`) and `OrcaSolver` (Optimal Reciprocal Collision Avoidance, ported from RVO2).
  - Targets: `CellCenterTargets` or `SlotTargets`, a slot per agent on a hexagonal lattice around the goal.
  - Arrival: `HoldPosition` or `StepAsideReturnHome`, which steps aside for movers (`AgentState.YIELDING`) and returns home.
  - Congestion: `DensityCostModel` feeds crowding back into the cost fields as surcharges without portal rebuilds and keeps terrain costs apart.
  - Every part is an exchangeable strategy with optional `CrowdLifecycle` hooks. `crowdPresets` returns complete strategies, and `configure()` retunes the simulation and every built-in strategy while it runs.
  - Runs are deterministic. `math: 'strict'` makes them bit-identical across JavaScript engines, and `snapshot()` with `CrowdSimulation.restore()` continues a simulation bit-identically from its complete state.
