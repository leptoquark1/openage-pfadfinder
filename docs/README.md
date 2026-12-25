# Documentation

This folder documents both packages of the workspace: the pathfinder `@leptoquark1/openage-pfadfinder` and the crowd
simulation `@leptoquark1/openage-pfadfinder-crowd`. Installation and usage are in the [root README](../README.md).

| Document | Pathfinder | Crowd |
| --- | --- | --- |
| [API reference](API.md) | Every class, field and helper with its signature | Every class, option and extension point with its signature |
| [Architecture](ARCHITECTURE.md) | Domains, data flows, caching, contracts (sections 1–12) | How the plugin relies on the core, its strategy axes (section 13) |
| [Crowd](CROWD.md) | — | Tick, strategies, defaults, congestion, determinism, snapshots, extension points |
| [Benchmarks](BENCHMARK.md) | `updateCosts`, single vs. batched | Time per `step()` by crowd size and strategy |
| [Releasing](RELEASING.md) | —  | —  |
| [Development](DEVELOPMENT.md) | —  | —  |

## Contents

1. [Architecture](#architecture)
2. [Core concepts](#core-concepts)
3. [Algorithms](#algorithms)
4. [Performance](#performance)
5. [Project structure](#project-structure)
6. [Demo](#demo)

## Architecture

**Pathfinder.** Two-stage hierarchical pathfinding:

1. **High-Level (Portal A\*)**: A\* search on the portal graph to find which sectors to traverse.
2. **Low-Level (Flow Fields)**: Per-sector cost → integration → flow field pipeline.

```text
PathRequest → Grid → identify start/target sectors
  → Portal A* (high-level path through sectors)
  → Flow-Field integration per sector (low-level directions)
  → Waypoint extraction
  → Path returned
```

**Crowd.** A `CrowdSimulation` runs on one grid of a pathfinder in fixed timesteps. It uses the public API of the
pathfinder only and changes nothing in its core.

```text
step() → assign pending targets
  → congestion: observe densities, write cost surcharges
  → guidance: plan or refresh routes (flow routes or paths)
  → per agent: preferred velocity → modifiers → velocity solver → speed clamp
  → move against walls → resolve overlaps → update states
```

Strategies vary along three axes, each behind one interface: the velocity solver (social forces or ORCA), the target
model (goal cell center or slots) and the behavior after arrival (hold position or step aside and return home).

## Core concepts

**Pathfinder**

| Component            | Description                                                                                   |
| -------------------- | --------------------------------------------------------------------------------------------- |
| **CostField**        | Per-cell movement cost (Uint8Array, 1–254 passable, 255 impassable)                           |
| **IntegrationField** | Accumulated cost from target via wavefront + LOS (Uint16Array + Uint8Array flags)             |
| **FlowField**        | Per-cell movement direction toward lowest-cost neighbor (Uint8Array, 4-bit dir + 4-bit flags) |
| **Sector**           | Square grid subdivision with its own CostField + Portals                                      |
| **Portal**           | Bidirectional gateway between adjacent sectors                                                |
| **Grid**             | Collection of sectors, manages portal graph                                                   |
| **Integrator**       | Orchestrates field computation with caching                                                   |
| **Pathfinder**       | Main interface — `getPath()` coordinates both stages                                          |

**Crowd**

| Component                       | Description                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| **CrowdSimulation**             | Agents, fixed timestep, states, snapshots; `step()` runs the tick above                     |
| **GuidanceProvider**            | Preferred velocity towards the target: shared flow routes or one path per agent             |
| **PreferredVelocityModifier**   | Shapes the preferred velocity before the solver, e.g. the side rule                         |
| **VelocitySolver**              | Chooses the new velocity: `SocialForceSolver` with steering forces, or `OrcaSolver`         |
| **TargetAssigner**              | Chooses the point within the goal: the goal cell center or a slot per agent                 |
| **ArrivalBehavior**             | Preferred velocity of agents at rest: hold position, or step aside and return home         |
| **CongestionModel**             | Feeds crowd density back into the cost fields as surcharges                                 |

## Algorithms

**Pathfinder**

- **LOS Integration**: Wavefront with Bresenham line-of-sight shadowcasting.
- **Cost Integration**: Dijkstra-like wavefront expansion (4-connected).
- **Flow Field Build**: Gradient descent on integration costs (8-connected).
- **Portal A\***: A\* on the portal graph with a Euclidean heuristic.
- **Field Caching**: Integration and flow fields cached per portal-sector pair.

**Crowd**

- **Predictive avoidance**: Time-to-collision power law (Karamouzas, Skinner and Guy 2014) plus short-range separation.
- **ORCA**: Optimal Reciprocal Collision Avoidance, the incremental linear programs of RVO2.
- **Lane formation**: Side rule in counter-flow (Moussaïd et al. 2009).
- **Slots**: Hexagonal lattice around the goal, reachability by flood fill, greedy assignment.
- **Overlap resolution**: Positional correction in fixed pair order, several Gauss–Seidel passes.
- **Congestion**: Density splat, smoothing and hysteresis into cost surcharges, without portal rebuilds.

## Performance

**Pathfinder.** All fields use Typed Arrays (`Uint8Array`/`Uint16Array`) matching the C++ `uint8_t`/`uint16_t` data
layout. The BinaryHeap provides O(log n) priority queue operations for A\*.

| Aspect            | C++ openage         | TypeScript             |
| ----------------- | ------------------- | ---------------------- |
| Cost Field        | `vector<uint8_t>`   | `Uint8Array`           |
| Integration Cost  | `uint16_t`          | `Uint16Array`          |
| Integration Flags | `uint8_t`           | `Uint8Array`           |
| Flow Field        | `uint8_t` (4+4 bit) | `Uint8Array` (4+4 bit) |
| Priority Queue    | PairingHeap         | BinaryHeap             |

**Crowd.** Agents live in a structure of typed arrays, packed in ascending id. A uniform spatial hash answers neighbor
queries with a ring search that stops once no closer agent can follow, so dense crowds stay affordable. With
`math: 'strict'`, results are bit-identical across JavaScript engines at about 1 % cost.

Measured numbers for both packages are in [BENCHMARK.md](BENCHMARK.md).

## Project structure

```text
packages/pfadfinder/                  Published library (@leptoquark1/openage-pfadfinder)
  src/index.ts                        Public package entry point (subpath ".")
  src/lib/adapter/                    Cost-map helpers
  src/lib/core/                       Cost/integration/flow fields, integrator, field cache
  src/lib/graph/                      Grid, Sector, Portal
  src/lib/internal/                   BinaryHeap, Bresenham line
  src/lib/pathfinding/                Pathfinder, portal graph A*, routing
  src/shared/                         Constants, bit ops, coordinates, types
  test/                               Vitest test suite
  scripts/bench.ts                    Pathfinder benchmark
packages/crowd/                       Published crowd plugin (@leptoquark1/openage-pfadfinder-crowd)
  src/simulation.ts                   CrowdSimulation: tick and agent API
  src/agent-states.ts                 State of each agent after the move
  src/simulation-snapshot.ts          Save and restore a simulation
  src/guidance/                       Flow route and path guidance
  src/steering/                       Steering forces and modifiers: power law, separation, side rule
  src/solvers/                        Velocity solvers: social force, ORCA
  src/targets/                        Target assigners: cell center, slots
  src/arrival/                        Arrival behaviors: hold position, step aside and return home
  src/collision/                      Walls and overlap resolution
  src/congestion/                     Density field and cost surcharges
  test/                               Vitest test suite
  scripts/bench.ts                    Crowd benchmark
apps/demo/                            Interactive playground (React + Vite, deployed to GitHub Pages)
docs/                                 This documentation
.github/workflows/                    CI and release automation
.changeset/                           Changesets configuration
```

## Demo

The demo in `apps/demo` uses both packages. The playground shows the pathfinder's flow fields with targets, roaming mobs
and moving obstacles. The crowd scene runs groups of mobs on the crowd package; its panel switches every crowd strategy
and option live, and the performance panel offers a determinism check. The [demo README](../apps/demo/README.md)
describes the interface, section 10 of the [architecture document](ARCHITECTURE.md) the use of the packages.
