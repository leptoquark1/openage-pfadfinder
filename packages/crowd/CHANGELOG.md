# @leptoquark1/openage-pfadfinder-crowd

## 0.0.0

### Minor Changes

- 10d9e2a: First release of the crowd plugin: `CrowdSimulation` moves agents along the pathfinder's flow routes in fixed timesteps, with predictive collision avoidance (time-to-collision power law), separation, lane formation by the side rule, wall collision and deterministic overlap resolution. `DensityCostModel` feeds crowding back into the cost fields as surcharges without portal rebuilds, keeping terrain costs apart. Agents follow shared flow fields (`FlowRouteGuidance`) or a path of their own each (`PathGuidance`). Every part is an exchangeable strategy (`GuidanceProvider`, `PreferredVelocityModifier`, `SteeringForce`, `CongestionModel`), and the built-in ones can be retuned while the simulation runs (`configure()`). Runs are deterministic; `math: 'strict'` makes them bit-identical across JavaScript engines for lockstep simulations, and `snapshot()` with `CrowdSimulation.restore()` continues a simulation bit-identically from its complete state.
