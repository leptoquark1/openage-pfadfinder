# Crowd

Reference of `@leptoquark1/openage-pfadfinder-crowd`: the tick, every strategy with its defaults, congestion,
determinism, snapshots and extension points. Signatures are in the [API reference](API.md#crowd-plugin). The [package README](../packages/crowd/README.md) gives the short overview;
[ARCHITECTURE.md](ARCHITECTURE.md#13-the-crowd-plugin) describes how the plugin relies on the pathfinder's core.

## Contents

1. [Usage](#usage)
2. [How a tick works](#how-a-tick-works)
3. [Strategies](#strategies)
4. [Built-in strategies](#built-in-strategies)
5. [Congestion and the cost fields](#congestion-and-the-cost-fields)
6. [Determinism](#determinism)
7. [Snapshots](#snapshots)
8. [Extending](#extending)
9. [Performance](#performance)
10. [References](#references)

## Usage

```typescript
import { buildGrid, Pathfinder } from '@leptoquark1/openage-pfadfinder';
import { CrowdSimulation, DensityCostModel } from '@leptoquark1/openage-pfadfinder-crowd';

const pathfinder = new Pathfinder();
pathfinder.addGrid(buildGrid(costs, { width: 256, height: 256 }, 16));

const crowd = new CrowdSimulation(pathfinder, 0, {
  timestep: 1 / 20,                    // fixed: every step() advances exactly this
  congestion: new DensityCostModel(),  // optional: crowds make cells more expensive
});

const id = crowd.addAgent({ position: { x: 3.5, y: 4.5 }, radius: 0.4, maxSpeed: 2, goal: { ne: 200, se: 180 } });

// the host owns real time and feeds fixed steps
let acc = 0;
function frame(dtSeconds: number) {
  acc += dtSeconds;
  while (acc >= crowd.timestep) {
    crowd.step();
    acc -= crowd.timestep;
  }
  const p = crowd.getPosition(id);   // a copy, in cells
  const state = crowd.getState(id);  // IDLE | MOVING | ARRIVED | UNREACHABLE | STUCK | YIELDING
}
```

`crowd.hasArrived(id)` tells whether an agent reached its goal; it also counts `YIELDING` agents with a goal (see [Strategies](#strategies)).

Strategies change while the simulation runs: every built-in strategy and the simulation itself have `configure(options)` (omitted options keep their value, an invalid one throws a `RangeError` and changes nothing) and an `options` getter returning every option. `CrowdSimulation.configure()` covers `neighborRadius`, `maxNeighbors`, `arrivalRadius`, `arrivalChainGap`, `stuckDistance` and `stuckTime`; `timestep`, `math`, `hashCellSize` and the components need a new simulation. `addAgent()` takes an optional initial `velocity`, e.g. to carry agents over into a new simulation.

More on the simulation: `setGoal(id, goal, target?)` gives a new goal, optionally with an explicit target point; `getTarget()` and `getHome()` return an agent's target and home. `plan()` plans routes without moving anyone (e.g. right after goals or terrain changed, to draw the routes before the next step), `setMaxSpeed()` changes an agent's top speed (e.g. by the terrain under it), `teleport()`, `removeAgent()`, `forEachNeighbor()`. `FlowRouteGuidance.getRoute(agent)` returns the route an agent follows, to draw it. The playground in [`apps/demo`](../apps/demo/src/world/world.ts) is a complete consumer.

Lengths are in **cells**, times in **seconds**. Cell `(ne, se)` covers `[ne, ne + 1) × [se, se + 1)`, so its center is `(ne + 0.5, se + 0.5)`; `x` runs along `ne`, `y` along `se`.

## How a tick works

`CrowdSimulation.step()`:

0. **Targets**: agents that got a goal without a target since the last tick get one from the `TargetAssigner`, one request per (group, goal).
1. **Congestion** (optional): `observe()` takes in where the agents are; `commit()` writes cost surcharges when due. Changed sectors are invalidated in the guidance.
2. **Guidance**: `prepare()` plans or refreshes routes within its budget. Next, the modifiers, the solver and the arrival behavior run their optional `prepare()`.
3. Per agent, in ascending id, all from the state at the start of the tick:
   - **preferred velocity** from the guidance (towards the target, ignoring others; braking near it), or from the `ArrivalBehavior` for agents at rest (`ARRIVED`, `IDLE`, `YIELDING`),
   - **preferred-velocity modifiers** (the side rule),
   - **velocity solver**: `SocialForceSolver` (default) adds the goal term `(v_pref − v)/ξ` and every `SteeringForce` (avoidance, separation), clamped to `maxAccel`; `OrcaSolver` picks the velocity from velocity obstacles. The velocity is clamped to `maxSpeed`.
4. **Movement** against the walls, in sub-steps (no tunneling), sliding along them.
5. **Overlap resolution**: several deterministic passes, each followed by pushing agents out of walls again.
6. **States**: `IDLE` (no goal), `MOVING`, `ARRIVED` (within `arrivalRadius` of its target, or touching an agent of its group resting at the same goal), `UNREACHABLE` (no route), `STUCK` (less than `stuckDistance` progress in `stuckTime`; it keeps trying), `YIELDING` (at rest, but stepping aside or returning home).

The side rule acts on the *preferred* velocity, before avoidance, so avoidance always has the last word on the direction.

## Strategies

A strategy combines one implementation per axis. `crowdPresets` returns complete combinations with fresh instances; spread one into the options and override what differs:

```typescript
new CrowdSimulation(pathfinder, 0, { timestep: 1 / 20, ...crowdPresets.orca(), neighborRadius: 7 });
```

| Axis | Option | Interface | `crowdPresets.socialForce()` (default) | `crowdPresets.orca()` |
| --- | --- | --- | --- | --- |
| Velocity choice | `solver` | `VelocitySolver` | `SocialForceSolver` | `OrcaSolver` |
| Target model | `targets` | `TargetAssigner` | `CellCenterTargets` | `SlotTargets` |
| Behavior after arrival | `arrival` | `ArrivalBehavior` | `HoldPosition` | `StepAsideReturnHome` |
| Preferred velocity | `preferredModifiers` | `PreferredVelocityModifier` | `[SideRule]` | `[]` |
| Chain arrival | `arrivalChainGap` | — | 0.2 | 0 |

- **Solvers**: Only `SocialForceSolver` runs `SteeringForce`s; `OrcaSolver` ignores them. Steering that must work with every solver belongs in a `PreferredVelocityModifier`. `OrcaSolver` also ignores `maxAccel`, so its velocities stay collision-free in the sense of ORCA; `maxAccel` has no effect with it.
- **ORCA neighbors**: ORCA only sees neighbors within `neighborRadius`, so agents beyond it can still collide within `timeHorizon`. Keep `neighborRadius ≥ timeHorizon · 2 · maxSpeed + 2 · radius`.
- **ORCA walls**: By default, walls stay with the wall collision. With an `obstacleTimeHorizon` above 0, every blocked cell within `radius + obstacleTimeHorizon · maxSpeed` adds an obstacle line towards its nearest point. A corner inside a continuing wall adds none, so a straight wall does not slow agents sliding along it. Obstacle lines always hold; only neighbor lines give way when the lines leave no room. They keep agents off corners, but they jam crowds in narrow passages: 30 agents need about twice as long through a door one cell wide with 0.25 s. Hence the default 0.
- **Targets**: `setGoal()` without a target puts the agent into a pending set. The next `step()` or `plan()` hands all pending agents of one (group, goal) to the assigner as one batch, so one order to many agents forms one formation. Routes stay shared per (group, goal); both guidance providers head straight for a target that differs from the goal cell center once it is in straight sight (`FlowRouteGuidance`: within `lookahead` cells). `applyTerrain()` reassigns targets within one cell of a changed cell.
- **Straight sight**: Both guidance providers test it with the agent's body. Swept straight from the agent's actual position, the body has to keep its radius of clearance from every blocked cell it passes (`isSweepClear()`); a wall it only reaches at the destination does not count. `FlowRouteGuidance` tests every aim this way, so its agents do not aim past a corner they would catch. Where the flow route jumps straight to the goal but the body would catch a corner, it follows the flow direction of the agent's cell instead. `PathGuidance` tests only the shortcut to an own target and the skip to the next waypoint; it aims at its current waypoint without the test. The pathfinder chooses these waypoints with the cell-center test (`isLineWalkable()`).
- **Slots**: `SlotTargets` places slots on a hexagonal lattice around the goal. A slot is valid when a flood fill over passable cells reaches it within `searchRadius` steps, when it keeps the agent's radius of clearance from walls, and when no other agent with the same goal holds it. Agents nearer the goal take the inner slots; the assignment is greedy, so paths may cross sideways. With chain arrival, outer agents would arrive on contact with inner ones before they reach their slots, hence `arrivalChainGap: 0` in the ORCA preset.
- **Home**: an agent's home is where it turned `ARRIVED` or `IDLE`, was added without a goal or teleported to.
- **Yielding**: `StepAsideReturnHome` makes parked agents step aside for movers on a collision course and return home afterwards; the state is `YIELDING` meanwhile. It turns `ARRIVED` again once home, so handlers that react to `ARRIVED` on every tick fire again: ask `hasArrived()` instead. When another agent occupies its home for `giveUpTime`, the agent settles where it is.

## Built-in strategies

| Part | Class | What it does | Source |
| --- | --- | --- | --- |
| Guidance | `FlowRouteGuidance` | Follows `Pathfinder.getFlowRoute()`; routes shared per (group, goal), planning budgeted, staleness by cost field versions | — |
| Guidance | `PathGuidance` | One path per agent from `Pathfinder.getPath()`: heads for its waypoints, skips ahead in straight sight, replans when the line is blocked or every `replanInterval` | — |
| Velocity | `SocialForceSolver` | Goal force plus steering forces, acceleration clamp | Helbing and Molnár 1995 |
| Velocity | `OrcaSolver` | Optimal Reciprocal Collision Avoidance, the linear programs of RVO2 | van den Berg et al. 2011 |
| Targets | `CellCenterTargets` | Every agent to the goal cell center | — |
| Targets | `SlotTargets` | A slot per agent on a hexagonal lattice around the goal, reachable and clear of walls | — |
| Arrival | `HoldPosition` | Agents at rest stand still | — |
| Arrival | `StepAsideReturnHome` | Step aside for movers, return home afterwards, settle when home stays occupied | — |
| Avoidance | `PowerLawAvoidance` | Time-to-collision power law, `F = −∇ₓ(k/τ² · e^(−τ/τ₀))` | Karamouzas, Skinner, Guy 2014 |
| Short range | `Separation` | Repulsion when bodies (nearly) touch, where τ is ill-conditioned | Reynolds 1999 |
| Lanes | `SideRule` | In counter-flow, turn to the own right (or left); overtake slower agents on the other side | Moussaïd et al. 2009 |
| Overlaps | `OverlapResolver` | Positional correction in fixed pair order, several passes | — |
| Congestion | `DensityCostModel` | Density splat → smoothed surcharge with hysteresis → cost fields | Continuum Crowds' density splat, Treuille et al. 2006 |

### Defaults

| Option | Default | Meaning |
| --- | ---: | --- |
| **`CrowdSimulation`** | | |
| `neighborRadius` / `maxNeighbors` | 4 / 10 | Neighbors considered per agent (nearest first, ties by id) |
| `hashCellSize` | 2 | Bucket size of the neighbor grid |
| `arrivalRadius` / `arrivalChainGap` | 0.5 / 0.2 | Arrival at the target / next to agents resting at the same goal (0: off) |
| `stuckDistance` / `stuckTime` | 0.5 / 2 s | `STUCK` detection |
| `math` | `'native'` | `'strict'`: bit-identical lockstep across JavaScript engines (see [Determinism](#determinism)) |
| **`SocialForceSolver`** | | |
| `relaxationTime` (ξ) | 0.5 s | How fast the velocity follows the preferred one |
| `forces` | `PowerLawAvoidance`, `Separation` | Steering forces added to the goal term (a part, not an option) |
| **`OrcaSolver`** | | |
| `timeHorizon` | 2 s | Collisions with other agents are avoided for this long |
| `obstacleTimeHorizon` | 0 s | Collisions with blocked cells are avoided for this long (0: no obstacle lines, walls only through the wall collision) |
| **`SlotTargets`** | | |
| `spacing` / `searchRadius` | 0.8 / 6 | Distance between slots / flood fill steps from the goal cell |
| **`StepAsideReturnHome`** | | |
| `horizon` / `inflate` / `lookRadius` | 1.5 s / 1.3 / 3 | Look-ahead for movers / wider bodies for the test / search radius for movers |
| `sideStepSpeed` / `returnDelay` | 0.7 / 1 s | Speed as a share of the top speed / calm time before returning home |
| `homeTolerance` / `giveUpTime` | 0.1 / 4 s | Home reached within / settle after no progress for |
| **`FlowRouteGuidance`** | | |
| `maxPlansPerTick` | 8 | Route plans per tick (UNSAFE replans do not count) |
| `lookahead` | 24 | Cells followed ahead along the flow; agents aim at the furthest one in straight sight. Transit-sector flow fields lead along the sector borders as a staircase, a long look-ahead cuts across it (1: cell by cell) |
| `slowRadius` | 1.5 | Braking distance before the target |
| `retryInterval` / `routeTtl` | 20 / 200 ticks | Retry of unreachable goals / drop of unused routes |
| **`PathGuidance`** | | |
| `maxPlansPerTick` / `replanInterval` | 8 / 2 s | Path plans per tick (blocked lines replan outside it, capped at 4×) / periodic replan (0: off) |
| `waypointRadius` / `slowRadius` / `retryInterval` | 0.35 / 1.5 / 20 ticks | Waypoint reached / braking distance / retry of unreachable goals |
| **`PowerLawAvoidance`** | | |
| `strength` (k) / `tau0` (τ₀) | 1.5 / 3 s | Interaction strength / exponential cutoff |
| `horizon` / `tauMin` / `maxForce` | 3 s / 0.2 s / 20 | Ignored beyond / saturation below / cap of the sum |
| **`Separation`** | | |
| `range` / `strength` | 0.2 / 8 | Gap below which it pushes / push at contact |
| **`SideRule`** | | |
| `side` / `strength` | `'right'` / 1 | Kept side / largest turn (45°) |
| `angle` / `horizon` / `inflate` / `lateral` | 45° / 2 s / 1.5 / 0.5 | Counter-flow cone / look-ahead / wider bodies for the test / offset passed the natural way |
| `overtake` / `overtakeBelow` | true / 0.75 | Overtake agents slower than 75 % of the own speed |
| **`OverlapResolver`** | | |
| `iterations` / `stiffness` | 4 / 1 | Passes per tick / share of an overlap removed per pass |
| **`DensityCostModel`** | | |
| `smoothingTime` (T) | 2 s | `α = 1 − e^(−dt/T)` |
| `freeDensity` / `costPerDensity` / `maxSurcharge` | 0.4 / 40 / 60 | Surcharge `min(max, round(k · max(0, ρ − free)))`, ρ in agents per cell |
| `riseThreshold` / `fallThreshold` / `maxStep` | 3 / 6 / 15 | Asymmetric hysteresis, change cap per write |
| `commitInterval` / `dwellTime` | 0.5 s / 1 s | Write rate / time a sector keeps its costs |

## Congestion and the cost fields

`DensityCostModel` writes `base + surcharge` into the sectors' cost fields, one version bump per sector and write. Impassable cells are never touched and a passable cell never becomes impassable, so no portal rebuild is needed; the pathfinder drops its cached fields of that sector and the next routes steer around the crowd.

- **Ownership contract.** The model keeps the base costs of every sector it wrote to. While it is active, change terrain through `CrowdSimulation.applyTerrain()`, not `Grid.updateCosts()`. Safety net: a cost field changed behind its back is re-based (every cell that differs from `base + surcharge` becomes its new base) and reported `UNSAFE`, so `dispose()` never restores outdated terrain.
- **Limitation.** By default, the portal graph's costs are geometric (portal distances), so congestion changes *how* a route crosses a sector, not *which* sectors it passes. Two bottlenecks in one sector: the crowd spreads over both. Two bottlenecks in different sectors: it does not. On a grid with [`portalCosts: 'terrain'`](API.md#portal-costs), new routes also avoid jammed sectors. The way to the first portal still counts as distance, so agents in a jam do not turn around. The model refreshes the portal costs of a sector with every write; a custom `CongestionModel` calls `Grid.refreshPortalCosts()` itself.
- **Line of sight.** The pathfinder treats every cell costing more than `COST_MIN` as an obstacle for line of sight. In a surcharged area routes therefore follow the flow cell by cell instead of heading straight for the goal (the guidance's `lookahead` still smooths the path).
- **Feedback loop.** Jam → detour → jam elsewhere can oscillate. Smoothing, asymmetric hysteresis, the change cap and the dwell time dampen it; they do not rule it out. With distance costs, the limitation above also confines it to alternatives within a sector.

### Stale and unsafe routes

A route remembers the cost field versions of its sectors. After a change it is:

- **`STALE`**: only costs changed (a surcharge the guidance was told about). The route stays safe to follow and is replanned within the planning budget.
- **`UNSAFE`**: passability may have changed (`applyTerrain()`, or any change nobody announced). The route is dropped; its agents replan at once, outside the budget.

A change in a sector no route passes does not reroute anything.

## Determinism

Deterministic for identical inputs, timestep and call order: agents are processed in ascending id, neighbors by (distance, id), overlap pairs in a fixed order, nothing is random, and route planning tie-breaks by portal edge order. `stateHash()` hashes ids, positions, velocities and states for regression tests and replay checks.

**Lockstep across engines.** ECMAScript defines `+ − × ÷` and `Math.sqrt` exactly, but leaves the accuracy of `Math.exp`, `Math.cos`, `Math.sin` and other transcendental functions to the engine. With `math: 'native'` (default) runs are therefore bit-identical only on the same engine. With `math: 'strict'` every built-in strategy computes these functions from exact operations (`strictExp`, `strictCos`, `strictSin`), so V8, SpiderMonkey and JavaScriptCore produce the same `stateHash()`. The cost is within measurement noise (about 1 % with 10,000 agents).

Custom strategies keep lockstep when they follow these rules:

- Use `ctx.math` (or `strictMath`) instead of `Math.exp`, `Math.cos`, `Math.sin`, `Math.pow`, `Math.hypot` and similar functions; `Math.sqrt`, `Math.floor`, `Math.min` and `Math.max` are exact.
- No `Math.random`, no clock, no locale: derive randomness from a seeded generator keyed by tick and agent id.
- Never let the iteration order of a `Map` or `Set` decide a result; sort by agent id instead, and break ties by id.
- Read agents only through the `CrowdContext` of the tick, never through state already changed in the same tick.

## Snapshots

`snapshot()` serializes the complete state into a `Uint8Array`. `CrowdSimulation.restore()` builds a simulation from it that continues bit-identically:

```typescript
const bytes = crowd.snapshot();
const copy = CrowdSimulation.restore(pathfinder, gridId, { timestep: 1 / 20, congestion: new DensityCostModel() }, bytes);
```

- **Contents**: Agents with ids, goals, targets, pending target assignments, homes, states and progress tracking, plus the tick and the neighbor grid layout. Routes are saved with their flow fields, budgets and invalidations, and congestion with its density field and surcharges.
- **Why not `addAgent()`**: A copy rebuilt from positions and velocities loses this state and diverges. Agents get other ids, `ARRIVED` and `STUCK` start over, and stale routes are planned again on today's costs.
- **Numbers**: Values are written as little-endian float64, so every bit survives, including `-0`.
- **Restore target**: Pass the same options with fresh component instances, and a pathfinder with the same terrain and the same `portalCosts`. The congestion model writes its surcharges back onto the grid.
- **Mismatches**: Other options, another map size, other terrain or other `portalCosts` throw a `SnapshotError` instead of diverging silently.
- **Lockstep**: Together with `math: 'strict'`, a snapshot continues bit-identically on another JavaScript engine or in another process.
- **Custom components**: Guidance providers and congestion models need `saveState(writer)` and `loadState(reader)` for snapshots; without them `snapshot()` throws. Modifiers, solvers and forces with state of their own implement the same pair. Every component is compared by its `kind` and, when it exposes an `options` getter, by its options. Without a `kind`, the class name counts, which minifiers change; set `readonly kind = 'my-guidance'` so that snapshots work across builds. A subclass of a built-in component inherits its `kind`; give it one of its own when it behaves differently.

## Extending

Every strategy is an interface; pass your own in the options.

```typescript
import {
  type CrowdContext,
  CrowdSimulation,
  type NeighborList,
  PowerLawAvoidance,
  Separation,
  SocialForceSolver,
  type SteeringForce,
  type Vec2,
} from '@leptoquark1/openage-pfadfinder-crowd';

/** Keep a group together: pull towards the neighbors of the same group. */
class Cohesion implements SteeringForce {
  accumulate(ctx: CrowdContext, i: number, neighbors: NeighborList, out: Vec2): void {
    const a = ctx.agents;
    for (let n = 0; n < neighbors.count; n++) {
      const j = neighbors.index[n]!;
      if (a.group(j) === a.group(i)) {
        out.x += (a.x(j) - a.x(i)) * 0.2;
        out.y += (a.y(j) - a.y(i)) * 0.2;
      }
    }
  }
}

new CrowdSimulation(pathfinder, 0, {
  timestep: 1 / 20,
  solver: new SocialForceSolver({ forces: [new PowerLawAvoidance(), new Separation(), new Cohesion()] }),
});
```

| Interface | Role |
| --- | --- |
| `GuidanceProvider` | Preferred velocity of an agent (`prepare`, `preferredVelocity`, `invalidate`, `release`, `dispose`) |
| `PreferredVelocityModifier` | Shapes the preferred velocity before the solver |
| `VelocitySolver` | Chooses the new velocity from the preferred one and the neighbors |
| `TargetAssigner` | Chooses the target point within the goal for a batch of agents |
| `ArrivalBehavior` | Preferred velocity of agents at rest; returns `'hold'`, `'yield'` or `'settle'` |
| `SteeringForce` | Adds an acceleration inside `SocialForceSolver`; reads the state at the start of the tick |
| `CongestionModel` | `attach`, `observe`, `commit` (returns `stale` / `unsafe` sectors), optional `applyTerrain`, `dispose` |

Every extension point may set a `kind`, its name in [snapshots](#snapshots), and implement the optional `CrowdLifecycle` hooks: `prepare(ctx)` once per tick, `release(agent)` on `removeAgent()` and `setGoal()`, `dispose()`, and `saveState`/`loadState`. The simulation calls them on its top-level components; `SocialForceSolver` forwards them to its forces. Stateful strategies keep per-agent state in a `Map<AgentId, …>` and use it for lookups only.

Extension points see a narrow, read-only `CrowdContext`: `agents` (by dense index, valid within one tick), `neighbors`, `navigation` (costs, passability, sectors), `density`, `math` (the engine's or the strict functions, see [Determinism](#determinism)) and the tick. Providers that need the pathfinder take it in their constructor.

A Continuum Crowds guidance (Treuille et al. 2006) would implement `GuidanceProvider` on the same `DensityField` and replace `FlowRouteGuidance` and `DensityCostModel` together; nothing outside the guidance touches flow fields.

## Performance

`pnpm --filter @leptoquark1/openage-pfadfinder-crowd benchmark` prints the time per `step()` for 100 to 10,000 agents, uniformly spread and jammed around one goal, with the default strategy and with the ORCA preset; results in [docs/BENCHMARK.md](BENCHMARK.md#crowd). Neighbor queries cost O(n + candidates): a ring search stops once no closer agent can follow, so dense crowds stay affordable.

## References

- C. Reynolds, "Steering Behaviors For Autonomous Characters", GDC 1999.
- J. van den Berg, S. J. Guy, M. Lin, D. Manocha, "Reciprocal n-Body Collision Avoidance", Robotics Research, Springer 2011.
- I. Karamouzas, B. Skinner, S. J. Guy, "Universal Power Law Governing Pedestrian Interactions", Phys. Rev. Lett. 113, 238701, 2014.
- M. Moussaïd et al., "Experimental study of the behavioural mechanisms underlying self-organization in human crowds", Proc. R. Soc. B 276, 2009.
- A. Treuille, S. Cooper, Z. Popović, "Continuum Crowds", ACM SIGGRAPH 2006.
- D. Helbing, P. Molnár, "Social force model for pedestrian dynamics", Phys. Rev. E 51, 1995 (the goal force of `SocialForceSolver`; its distance-based repulsion is replaced by the power law, which reacts to the predicted collision).
