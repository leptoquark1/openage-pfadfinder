# Plan: Exchangeable crowd strategies (ORCA, target locations, step aside, return home)

## Context

`CrowdSimulation` combines one fixed strategy: the goal force `(v_pref − v)/ξ`, the steering forces and arrival at the goal cell center. This pipeline is hardcoded in `simulation.ts` (`step()` and `updateStates()`). A second combined strategy needs the same hooks: Optimal Reciprocal Collision Avoidance (ORCA), per-agent target locations, step aside and return home. It does not fit `SteeringForce`, because ORCA picks a velocity instead of adding an acceleration.

Lockstep across engines already exists (`math: 'strict'`, `strict-math.ts`, perturbation test in `determinism.test.ts`). Every new part must keep it.

## Design: three axes, one interface each

Strategies differ along three independent axes. Each axis gets a small interface, and a preset combines one implementation per axis.

| Axis | Interface | Implementations |
| --- | --- | --- |
| Velocity choice | `VelocitySolver` | `SocialForceSolver` (current behavior), `OrcaSolver` |
| Target model | `TargetAssigner` | `CellCenterTargets` (current behavior), `SlotTargets` |
| Behavior after arrival | `ArrivalBehavior` | `HoldPosition` (current behavior), `StepAsideReturnHome` |

The defaults reproduce today's behavior bit for bit. The existing determinism test only compares two runs with each other, so it has no baseline. Before phase 1, a test therefore pins the `stateHash()` values of the determinism scenario on the current commit. It covers native and strict math, both guidance providers, and runs with and without congestion. These pinned values must stay unchanged after phases 1, 2 and 3.

### Shared lifecycle

Every extension point (modifier, force, solver, assigner, behavior) may implement optional hooks:

```typescript
interface CrowdLifecycle {
  prepare?(ctx: CrowdContext): void;
  release?(agent: AgentId): void;
  dispose?(): void;
  saveState?(writer: SnapshotWriter): void;
  loadState?(reader: SnapshotReader): void;
}
```

The simulation calls `prepare` once per tick, `release` on `removeAgent` and `setGoal`, and `dispose` on `dispose()`. Stateful strategies keep per-agent state in a `Map<AgentId, …>` and use it for lookups only, never for iteration that decides a result.

- **Order per tick**: `step()` first flushes the pending targets (assigner `prepare`, then `assign`). Next come congestion and `guidance.prepare`, then `prepare` of the modifiers, the solver and the arrival behavior. `plan()` runs only the flush and `guidance.prepare`.
- **Composites**: The simulation calls the hooks on top-level components only. A component that owns parts, such as `SocialForceSolver` with its forces, forwards every hook to them, including `saveState`/`loadState`.

### `VelocitySolver`

```typescript
interface VelocitySolver extends CrowdLifecycle {
  solve(ctx: CrowdContext, agent: number, neighbors: NeighborList, preferred: Readonly<Vec2>, out: Vec2): void;
}
```

- The simulation keeps the preferred velocity, the modifiers, the speed clamp, walls and overlap resolution.
- Each solver decides on the acceleration limit itself (decision 2). `AgentView` gains `maxAccel(i)` for that purpose.
- `SocialForceSolver({ relaxationTime, forces })` holds the current goal force, the steering forces and the acceleration clamp.
  - Its `options` getter returns only `{ relaxationTime }`. A separate `forces` getter exposes the forces.
  - The forces must stay out of `options`: `optionsFingerprint` serializes `options` with `JSON.stringify`. Force instances carry scratch fields such as `PowerLawAvoidance.scratch`, which change every tick, so a restore would throw.
  - The configuration fingerprint walks into the forces and records `kind` and options per force.
  - Today `simulation.ts` calls `saveState`/`loadState` on the forces directly; afterwards the solver forwards them.
- `forces` and `relaxationTime` leave `CrowdOptions` (decision 1). `preferredModifiers` stay top-level, because they work with every solver.
- Only `SocialForceSolver` runs `SteeringForce`s; `OrcaSolver` ignores them. Steering that must work with every solver belongs in a `PreferredVelocityModifier`. The README documents this.
- `OrcaSolver({ timeHorizon })` ports the RVO2 linear programs (`linearProgram1/2/3`). It needs only `sqrt` and arithmetic, so it is lockstep-safe without `ctx.math`.
- `OrcaSolver` ignores `maxAccel`, so its velocities stay collision-free in the sense of ORCA. The README documents that `maxAccel` has no effect with ORCA.
- Constraint order follows the neighbor list, sorted by (distance, id). That ordering keeps the incremental linear program deterministic.
- ORCA only sees neighbors within `neighborRadius`. Agents beyond it can still collide within `timeHorizon`, so the README documents the bound `neighborRadius ≥ timeHorizon · 2 · maxSpeed + 2 · radius`.
- Walls stay with `moveWithWalls`; ORCA obstacle lines for wall cells are out of scope for the first version.

### Target locations

- `AgentStore` gains `targetX`/`targetY`; `AgentView` gains `targetX(i)`/`targetY(i)`.
- `setGoal(id, goal, target?)` accepts an explicit target point. Without one, the assigner decides.
  - An explicit target must be finite and lie on a passable cell of the map; otherwise `setGoal` throws.
- **Pending set**: `setGoal()` without a target sets the target to the goal cell center and puts the agent into a pending set.
  - `step()` and `plan()` flush the set first, so one order to many agents forms one batch.
  - The pending set is simulation state: snapshots carry it, so a snapshot between `setGoal()` and `step()` restores correctly.
- `TargetAssigner.assign(ctx, request)` receives all pending agents of one (group, goal) pair. It receives them by ascending id and writes one target per agent. Pairs run in the order of their lowest agent id.
- `CellCenterTargets` returns the goal cell center for everyone, as today.
- `SlotTargets({ spacing, searchRadius })` places slots on a hexagonal lattice around the goal. The lattice uses `Math.sqrt(3) / 2`, so no trigonometry is needed.
- A slot is valid only when all of these hold:
  - A flood fill from the goal cell over passable cells reaches its cell within `searchRadius` steps. Slots behind a wall or across a long detour drop out; a passable cell alone is not enough.
  - Its point keeps at least the agent's radius of clearance from blocked cells, so the body center can reach it.
  - No agent with the same goal holds it, whatever its group. This includes agents parked by an earlier order.
- Slots are sorted by (flood distance, distance to goal, ne, se), and agents are assigned greedily by (distance to goal, id).
  - Greedy assignment can cross paths sideways; the first version accepts this as a known limitation.
- When the valid slots run out, the remaining agents get the goal cell center.
- `applyTerrain()` puts agents back into the pending set when their target lies within one cell of a changed cell. A blocked slot would otherwise leave its agent `STUCK` for good.
- **Final approach**: Routes stay keyed by (group, goal cell), so agents with different slots still share them.
  - Both guidance providers aim straight at the target once the line from the agent's cell to the target cell is walkable (`isLineWalkable`).
  - `FlowRouteGuidance` switches only within `lookahead` cells of the target. Without the switch, an agent on a slot outside the route's sectors gets no `route.next()` and plans a new route from there.
  - `PathGuidance` plans its path to the target cell instead of the goal cell.
  - Braking (`slowRadius`) uses the distance to the target instead of the distance to the goal cell center.
  - The switch applies only when the target differs from the goal cell center. The default thus keeps today's routes, aims and braking bit for bit.
- Arrival compares the distance to the target with `arrivalRadius`. Chain arrival (`arrivalChainGap`) stays available and matters mainly for `CellCenterTargets`.
  - With slots, chain arrival lets outer agents arrive on contact with inner ones, before they reach their slots. The ORCA preset therefore turns it off.

### `ArrivalBehavior`

```typescript
interface ArrivalBehavior extends CrowdLifecycle {
  preferredVelocity(ctx: CrowdContext, agent: number, neighbors: NeighborList, out: Vec2): 'hold' | 'yield' | 'settle';
}
```

- The simulation calls it for agents without active guidance (`ARRIVED`, `IDLE`, `YIELDING`) instead of using a zero preferred velocity.
- `AgentStore` gains `homeX`/`homeY`. Home is the position at the moment the agent turns `ARRIVED` or `IDLE`. `addAgent()` without a goal and `teleport()` set it as well. It is part of the simulation state and of the snapshot.
  - The target does not work as home. With `CellCenterTargets`, every agent of a (group, goal) shares one target and would push towards the same point. With chain arrival, an agent arrives far from its target.
- `HoldPosition` returns zero, as today.
- `StepAsideReturnHome({ horizon, inflate, lookRadius, sideStepSpeed, returnDelay, homeTolerance, giveUpTime })`:
  - **Threats**: The behavior queries `ctx.neighbors.within()` with its own `lookRadius` instead of the nearest-neighbor list. Inside a dense parked block, the nearest neighbors are all parked agents, so a mover would show up only at contact.
  - **Step aside**: a `MOVING`, `STUCK` or `YIELDING` neighbor on a collision course within `horizon` (time to collision with inflated radii) triggers a sideways velocity. The velocity points away from the mover's line of travel. The sign of the cross product chooses the side, and `fallbackDirection` breaks ties.
  - Counting `YIELDING` neighbors passes the yield on: the second row makes room for the first.
  - **Return home**: after `returnDelay` seconds without a threat, the agent heads home with arrive braking. It stops within `homeTolerance`.
  - **Give up**: Another agent may occupy home. When the agent makes no progress towards home for `giveUpTime` seconds, it returns `'settle'`. Without this rule it would stay `YIELDING` and keep pushing, because `YIELDING` agents are exempt from `STUCK` detection.
  - The threat timer and the progress timer live in a `Map<AgentId, …>` each and are cleared through `release`.
- New state `AgentState.YIELDING` (decision 3): an agent steps aside or returns home. The behavior reports this through its return value, and `updateStates()` sets the state.
  - `ARRIVED` or `IDLE` → `YIELDING` when the behavior yields.
  - `YIELDING` → `ARRIVED` (with a goal) or `IDLE` (without one) once the agent is back within `homeTolerance` and the behavior holds.
  - `'settle'`: the current position becomes home, and the agent turns `ARRIVED` or `IDLE` at once.
  - `YIELDING` agents count as resting for chain arrival and are exempt from `STUCK` detection.
  - `setGoal()` from `YIELDING` behaves like from any other state.
- **Callers of `ARRIVED`**: `YIELDING` breaks code that treats `ARRIVED` as "reached the goal".
  - The guidance gate in `step()` and the loop in `plan()` skip `YIELDING` agents, as they skip `ARRIVED` today.
  - `CrowdSimulation.hasArrived(id)` returns true for `ARRIVED`, and for `YIELDING` with a goal.
  - An agent re-enters `ARRIVED` after yielding, so handlers that react to `ARRIVED` on every tick fire again. The README documents this.
  - Phase 3 migrates the known call sites to `hasArrived()`: the group counts and the end check in `apps/demo/src/world/scene.ts`.

### Presets

`crowdPresets.socialForce()` and `crowdPresets.orca()` return `Partial<CrowdOptions>`. The ORCA preset combines `OrcaSolver`, `SlotTargets`, `StepAsideReturnHome`, `arrivalChainGap: 0` and no `SideRule`. It needs no `forces: []`, because the forces live in `SocialForceSolver` (decision 1).

### Configurability contract

Every built-in strategy follows the pattern of `PowerLawAvoidance` and `SideRule`:

- `configure(options)` changes options while the simulation runs; omitted options keep their value.
- An invalid option throws and changes nothing.
- The `options` getter returns every option as `Required<…Options>`.
- Parts a component is built from, such as the `forces` of `SocialForceSolver`, are not options. They stay out of `options` and `configure()`.
- `CrowdSimulation.configure()` changes its own live options (`neighborRadius`, `maxNeighbors`, `arrivalRadius`, `arrivalChainGap`, `stuckDistance`, `stuckTime`). Options that need a new simulation (`timestep`, `math`, `hashCellSize`) stay constructor-only.
- `OverlapResolver` has no `configure()` yet; phase 5 adds it.

The demo relies on this contract to make every option adjustable, as described in the next section.

## Demo extension

### Goals

- **Switchable**: The user switches the strategy as a whole (preset) or each axis on its own: solver, target model, arrival behavior.
- **Fully configurable**: Every option of every active implementation appears as a control. No option exists only in code.
  - Exceptions: `timestep` stays fixed by the demo's `CROWD_TIMESTEP`, and `hashCellSize` stays at its default.
- **Without interruption**: A switch keeps mob positions and velocities. Each implementation keeps its own tuning, so switching back restores the previous values.

### Settings model (`apps/demo/src/world/crowd.ts`)

The flat `CrowdSettings` splits into one selection per axis and one option object per implementation:

```typescript
interface CrowdSettings {
  readonly guidance: 'flow' | 'path';
  readonly solver: 'socialForce' | 'orca';
  readonly targets: 'cellCenter' | 'slots';
  readonly arrival: 'hold' | 'stepAsideReturnHome';
  readonly sideRule: 'right' | 'left' | 'off';
  readonly congestion: boolean;
  readonly math: 'native' | 'strict';
  readonly planningInterval: number;
  readonly options: {
    readonly simulation: SimulationTuning;
    readonly overlap: Required<OverlapResolverOptions>;
    readonly flowRoute: Required<FlowRouteGuidanceOptions>;
    readonly path: Required<PathGuidanceOptions>;
    readonly socialForce: Required<SocialForceSolverOptions>;
    readonly powerLaw: Required<PowerLawOptions>;
    readonly separation: Required<SeparationOptions>;
    readonly sideRule: Required<SideRuleOptions>;
    readonly orca: Required<OrcaSolverOptions>;
    readonly slots: Required<SlotTargetsOptions>;
    readonly stepAside: Required<StepAsideReturnHomeOptions>;
    readonly densityCost: Required<DensityCostOptions>;
  };
}
```

- `SimulationTuning` holds the options of `CrowdSimulation.configure()`.
- `planningInterval` (milliseconds) replaces today's `replanInterval`. It drives the world's planning tick (grid sync, route planning) and stays separate from `options.path.replanInterval`.
- A declarative parameter schema per implementation describes every option: key, label, unit, range, step and whether it applies live or needs a new crowd.
- The panel renders its controls from this schema, and `clampCrowdSettings` validates against it. Hand-written sliders and `CROWD_SETTING_RANGES` disappear.
- `needsNewCrowd` compares the axis selections, `math`, `congestion` and the options marked as rebuild-only. Every other change goes through `configure()`.
- `createCrowd` builds the parts from the selections. `Crowd` holds the active instances per axis instead of fixed fields.
- `ObstacleRepulsion` becomes a `PreferredVelocityModifier`. As a `SteeringForce`, `OrcaSolver` would ignore it, and agents would walk into moving obstacles between planning ticks.

### Presets

- A demo preset is a complete `CrowdSettings` value: selections plus options.
- Presets: **Social force (standard)**, **Social force (calibrated)** (the existing values) and **ORCA (RTS)** (`OrcaSolver`, `SlotTargets`, `StepAsideReturnHome`, side rule off, chain gap 0).
- `matchingCrowdPreset` compares the selections and the options of the active implementations only.
- After a manual change, the panel shows **Custom** and **defaults** resets to the selected strategy's preset.

### Crowd panel (`CrowdPanel.tsx`)

| Section | Content |
| --- | --- |
| Strategy | Preset selection; **defaults** button |
| Axes | Segmented controls for guidance, solver, target model, arrival behavior and side rule |
| Active options | Schema-driven controls of the active implementations, one collapsible group per implementation (for example, "ORCA", "Slots", "Step aside") |
| Simulation | Planning interval, neighbor radius, maximum neighbors, arrival radius, chain gap, stuck detection, overlap resolution; `math` switch **Native / Strict (lockstep)** |
| Congestion | Switch plus the `DensityCostModel` options |

The simplest options of each group appear first, and the rest sit behind **Advanced**, as today.

### Determinism check

- The performance panel gets a **Determinism check** button.
- It takes a snapshot, restores it into a shadow simulation and runs both in parallel.
- It shows the number of differing agent states and the largest position deviation; both must stay 0.
- This replaces the manual comparison through `addAgent` that produced the 21 differing states.
- **Own pathfinder**: The shadow runs on a pathfinder of its own, built from the same cost layers. Two `DensityCostModel`s on one grid would add their surcharges twice.
- **Same inputs**: A small wrapper forwards every mutating crowd call to both copies: `addAgent`, `removeAgent`, `setGoal`, `setMaxSpeed`, `teleport`, `applyTerrain` and `step`. The world calls `setMaxSpeed` per mob on every tick, and teleports and re-goals mobs on respawn.
- A grid rebuild or a crowd rebuild ends the check.
- The check runs for a fixed number of ticks, because it doubles the simulation cost.
- The demo's own components follow the lockstep rules too. `ObstacleRepulsion` replaces `Math.hypot` with `Math.sqrt`; otherwise the label **Strict (lockstep)** would overpromise.

### Visualization

- New state `YIELDING` gets its own mob color; the legend explains it.
- An optional overlay in the view panel draws target slots and home positions, with a line from a displaced agent to its home.
- The existing route overlay stays unchanged.

### Scene

- A new scene template **Parking** places a group at its slots around a goal. A second group then crosses the parked crowd. It shows step aside and return home directly.
- The guide tour gets one step that switches between **Social force** and **ORCA (RTS)** in this scene.

### Demo tests (`apps/demo/tests`)

- Every option of every built-in implementation has a schema entry: the keys of `instance.options` equal the schema keys. A new library option without a demo control fails this test.
- Each axis switch keeps the number of mobs, their positions and velocities.
- Switching to another implementation and back restores its previous options.
- Each preset matches itself; any changed option shows **Custom**.
- Live options reach the running instance without a rebuild; rebuild-only options build a new crowd.

## Determinism and lockstep

- Every new part reads only the `CrowdContext` of the tick (Jacobi update).
- Transcendental functions are allowed only through `ctx.math`. The source scan in `determinism.test.ts` already enforces this.
- Ties are broken by agent id. Slot ties are broken by (ne, se).
- `stateHash()` keeps covering ids, positions, velocities and states only, so the pinned values stay comparable. Snapshots carry targets, homes and the pending set, and the hash over the snapshot bytes covers them.
- Every change of the snapshot layout bumps `SNAPSHOT_FORMAT_VERSION`: phase 1 for `kind`, phase 2 for targets and the pending set, phase 3 for homes.
- Every new strategy with state implements `saveState`/`loadState` from the start; the restore test covers each one.
- The perturbation test (`does not depend on the engine math in strict mode`) runs for every preset.

## Implementation phases (one commit each)

| Phase | Content | Check |
| --- | --- | --- |
| 1 | Pin the `stateHash()` baselines first; `CrowdLifecycle`, `VelocitySolver`, `SocialForceSolver`; move integration and acceleration clamp out of `step()`; move `forces`/`relaxationTime` into the solver; component `kind` in the fingerprint; adapt demo and tests | Pinned `stateHash()` values unchanged; restore tests pass |
| 2 | Targets in the store and view, pending set, `TargetAssigner`, `CellCenterTargets`, `SlotTargets`, guidance final approach, reassignment on terrain changes | Slot tests: distinct, reachable, clear of walls, not held by other agents with the same goal, deterministic; pending set survives a snapshot; pinned hashes unchanged |
| 3 | Home state, `ArrivalBehavior`, `HoldPosition`, `StepAsideReturnHome`, `AgentState.YIELDING`, `hasArrived()`, migrate callers of `ARRIVED` | Mover passes a parked agent; the parked agent turns `YIELDING`, returns within tolerance and turns `ARRIVED` again; a mover crosses a dense parked block; an agent with an occupied home settles; pinned hashes unchanged |
| 4 | `OrcaSolver` | Unit tests of the linear programs; no overlap in head-on and crossing scenarios; lockstep test |
| 5 | Library presets, `CrowdSimulation.configure()`, `OverlapResolver.configure()`, README, `docs/ARCHITECTURE.md`, benchmark column for ORCA | Configure tests for every strategy, benchmark |
| 6 | Demo: settings model and parameter schema, `createCrowd` per axis, presets, planning interval setting, `ObstacleRepulsion` as modifier | Schema completeness test, switch tests |
| 7 | Demo: schema-driven crowd panel, `YIELDING` color, target and home overlay, determinism check | Demo tests; the determinism check reports 0 differences; manual check in the browser |
| 8 | Demo: **Parking** scene, guide tour step | Scene test |

## Decisions

1. **Options layout.** `forces` and `relaxationTime` move into `SocialForceSolver`; the package is unreleased (0.0.0). `preferredModifiers` stay top-level.
2. **Acceleration limit.** Each solver decides itself. `SocialForceSolver` clamps to `maxAccel`; `OrcaSolver` ignores it and stays collision-free.
3. **State while stepping aside.** New public state `AgentState.YIELDING`. Callers that ask whether an agent reached its goal use `hasArrived()` instead of comparing with `ARRIVED`.

## Out of scope

- ORCA obstacle lines for walls; walls stay with `moveWithWalls`.
- Formations moving with an anchor, leader-follower, Boids and Continuum Crowds. The three interfaces are designed so that these fit in later.
