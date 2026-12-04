---
'@leptoquark1/openage-pfadfinder-crowd': minor
---

Velocity choice becomes an exchangeable `VelocitySolver`. `SocialForceSolver` holds the goal force, the steering forces and the acceleration clamp, so `forces` and `relaxationTime` move from `CrowdOptions` into it (`solver: new SocialForceSolver({ relaxationTime, forces })`). Every extension point may implement the optional `CrowdLifecycle` hooks (`prepare`, `release`, `dispose`, `saveState`, `loadState`), and `AgentView` gains `maxAccel(i)`. Snapshots compare every component by class and options (format version 2).

Agents head for a target point within their goal. `setGoal(id, goal, target?)` and `AgentParams.target` take an explicit point; otherwise an exchangeable `TargetAssigner` chooses it for every (group, goal) batch at the start of the next `step()` or `plan()`. `CellCenterTargets` (default) keeps the goal cell center; `SlotTargets` gives every agent a slot of its own on a hexagonal lattice around the goal, reachable and clear of walls. Arrival, braking and the final approach of both guidance providers use the target, `applyTerrain()` reassigns targets next to changed cells, and `getTarget()` and `AgentView.targetX/targetY/targetPending` expose it. Snapshots carry targets and pending assignments (format version 3).

Agents at rest get an exchangeable `ArrivalBehavior` and a home position (`getHome()`, `AgentView.homeX/homeY`). `HoldPosition` (default) stands still; `StepAsideReturnHome` steps aside for movers on a collision course, returns home afterwards and settles when its home stays occupied. The new state `AgentState.YIELDING` marks agents that step aside or return home; `hasArrived()` counts it as arrived when the agent has a goal. Snapshots carry homes (format version 4).

`OrcaSolver` adds Optimal Reciprocal Collision Avoidance as a second velocity solver, ported from the linear programs of RVO2. It ignores `maxAccel` and steering forces, needs only exact arithmetic, and keeps lockstep.

`crowdPresets.socialForce()` and `crowdPresets.orca()` return complete strategies. `CrowdSimulation.configure()` changes `neighborRadius`, `maxNeighbors`, `arrivalRadius`, `arrivalChainGap`, `stuckDistance` and `stuckTime` while the simulation runs, and `OverlapResolver.configure()` its passes and stiffness.
