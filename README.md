<img src="https://raw.githubusercontent.com/leptoquark1/openage-pfadfinder/278f9cd77aed9e1082c31ce4869b2fe4fd913db0/apps/demo/public/favicon.svg" alt="openage Pfadfinder logo" width="64" align="right">

# openage Pfadfinder

[![npm](https://img.shields.io/npm/v/@leptoquark1/openage-pfadfinder?label=pfadfinder)](https://www.npmjs.com/package/@leptoquark1/openage-pfadfinder)
[![npm](https://img.shields.io/npm/v/@leptoquark1/openage-pfadfinder-crowd?label=crowd)](https://www.npmjs.com/package/@leptoquark1/openage-pfadfinder-crowd)
[![GitHub license](https://img.shields.io/github/license/leptoquark1/openage-pfadfinder)](https://github.com/leptoquark1/openage-pfadfinder)
[![npm](https://img.shields.io/badge/Interactive-Demo-blue?logo=htmx)](https://leptoquark1.github.io/openage-pfadfinder/)

> TypeScript port of the Pathfinding Subsystem

Dependency-free, native ESM TypeScript packages:

| Package | Purpose |
| --- | --- |
| `@leptoquark1/openage-pfadfinder` | Two-stage hierarchical flow-field pathfinding, a port of the [openage](https://github.com/SFTtech/openage) pathfinding system based on _Crowd Pathfinding and Steering Using Flow Field Tiles_ by Elijah Emerson |
| `@leptoquark1/openage-pfadfinder-crowd` | Crowd simulation on top of the pathfinder: collision avoidance, arrival in formation and congestion costs, deterministic for lockstep games |

Architecture, algorithms, performance and the project structure are described in [docs/README.md](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/README.md).

### [→ Try the interactive Demo](https://leptoquark1.github.io/openage-pfadfinder/)

## Installation

The pathfinder works on its own; the crowd package needs the pathfinder as a peer dependency.

```bash
# Pathfinding only
pnpm add @leptoquark1/openage-pfadfinder

# Pathfinding and crowd simulation
pnpm add @leptoquark1/openage-pfadfinder @leptoquark1/openage-pfadfinder-crowd
```

`npm install` and `yarn add` take the same package names. Both packages are ESM-only and ship TypeScript declarations.

## Usage

### Pathfinder

```typescript
import { Pathfinder, Grid, Sector, CostField, COST_MIN } from '@leptoquark1/openage-pfadfinder';

// Create a 4×4 grid with 10×10 sectors
const grid = new Grid(0, { width: 4, height: 4 }, 10);

// Populate sectors with cost fields
let sectorId = 0;
for (let sy = 0; sy < 4; sy++) {
  for (let sx = 0; sx < 4; sx++) {
    const cf = new CostField(10);
    cf.setCosts(new Uint8Array(100).fill(COST_MIN));
    grid.addSector(new Sector(sectorId++, { x: sx, y: sy }, cf));
  }
}

// Initialize portals and portal graph
grid.initPortals();
grid.initPortalNodes();

// Create pathfinder
const pathfinder = new Pathfinder();
pathfinder.addGrid(grid);

// Find a path
const path = pathfinder.getPath({
  gridId: 0,
  start: { ne: 2, se: 3 },
  target: { ne: 35, se: 28 },
});

console.log(path.result); // PathResult.FOUND (0)
console.log(path.waypoints); // [{ ne: 2, se: 3 }, { ne: 12, se: 10 }, ...]
```

Every class, field and helper with its signature is listed in the [API reference](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/API.md).

### Crowd simulation

The crowd moves many units along the pathfinder's routes on the same grid.

```typescript
import { CrowdSimulation, crowdPresets } from '@leptoquark1/openage-pfadfinder-crowd';

// One crowd on grid 0 of the pathfinder above, advanced in fixed steps of 1/20 s
const crowd = new CrowdSimulation(pathfinder, 0, { timestep: 1 / 20, ...crowdPresets.orca() });

const unit = crowd.addAgent({ position: { x: 2.5, y: 3.5 }, radius: 0.4, maxSpeed: 2, goal: { ne: 35, se: 28 } });

// Each frame: step, then read the agent back
crowd.step();
console.log(crowd.getPosition(unit), crowd.getState(unit), crowd.hasArrived(unit));
```

Strategies, options, determinism and snapshots are documented in the
[crowd documentation](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/CROWD.md).

## Development

Requires Node.js `>=20`. The workspace builds, lints and tests both packages and the demo together.

```bash
pnpm install
pnpm build       # dist/ of both packages, also needed by the demo's typecheck and tests
pnpm lint
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm test:perf   # timing-sensitive demo benchmarks (excluded from `pnpm test`)
pnpm check:package
```

Run everything that CI runs:

```bash
pnpm check
```

### Benchmarks

| Package | Command | Measures |
| --- | --- | --- |
| Pathfinder | `pnpm benchmark` | `updateCosts` single vs. batched, as a Markdown table (`--json` for JSON, `--pretty` for a terminal table) |
| Pathfinder | `pnpm benchmark latest` / `pnpm benchmark <other-build>` | The latest release or another build ("Then") against this build ("Now") |
| Crowd | `pnpm benchmark:crowd` | Time per `step()` for 100 to 10,000 agents, spread and jammed, with the default and the ORCA strategy |

Both commands take `--docs` to write their results to [docs/BENCHMARK.md](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/BENCHMARK.md).

### Demo

An interactive playground: roaming mobs and moving obstacles on the pathfinder's flow fields, ground elevation with a
WebGL 3D view, a crowd scene with groups and switchable crowd strategies, and a live performance panel.

Running the demo requires built packages:

```bash
pnpm build
pnpm --filter @leptoquark1/openage-pfadfinder-demo dev
```

Watch the packages and the demo together with:

```bash
pnpm -r --parallel dev
```

Releasing both packages is described in [docs/RELEASING.md](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/RELEASING.md).
