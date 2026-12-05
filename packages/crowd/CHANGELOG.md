# @leptoquark1/openage-pfadfinder-crowd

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
