# openage Pfadfinder - Crowd

Crowd simulation for [`@leptoquark1/openage-pfadfinder`](https://www.npmjs.com/package/@leptoquark1/openage-pfadfinder).
Units follow the pathfinder's routes and move as a crowd: they avoid each other, park in formation at their goal and
make room for others. Every part is an exchangeable strategy, and runs are deterministic for lockstep games.

```bash
pnpm add @leptoquark1/openage-pfadfinder @leptoquark1/openage-pfadfinder-crowd
```

## Usage

```typescript
import { buildGrid, Pathfinder } from '@leptoquark1/openage-pfadfinder';
import { CrowdSimulation, crowdPresets } from '@leptoquark1/openage-pfadfinder-crowd';

const pathfinder = new Pathfinder();
pathfinder.addGrid(buildGrid(costs, { width: 256, height: 256 }, 16));

// Every step() advances exactly one timestep (seconds)
const crowd = new CrowdSimulation(pathfinder, 0, { timestep: 1 / 20, ...crowdPresets.orca() });
const id = crowd.addAgent({ position: { x: 3.5, y: 4.5 }, radius: 0.4, maxSpeed: 2, goal: { ne: 200, se: 180 } });

// The host owns real time and feeds fixed steps
let pending = 0;
function frame(dtSeconds: number) {
  for (pending += dtSeconds; pending >= crowd.timestep; pending -= crowd.timestep) {
    crowd.step();
  }
  const position = crowd.getPosition(id); // in cells
  const arrived = crowd.hasArrived(id);
}
```

Lengths are in cells, times in seconds. `setGoal()` sends an agent elsewhere, `applyTerrain()` changes costs, and
`snapshot()` with `CrowdSimulation.restore()` continues a simulation bit-identically.

## Strategies

A preset combines one implementation per part; override single options next to it.

| Part | `crowdPresets.socialForce()` (default) | `crowdPresets.orca()` |
| --- | --- | --- |
| Velocity | Social forces: predictive avoidance and separation | ORCA: collision-free velocities |
| Target at the goal | Goal cell center for everyone | A slot of its own per agent |
| After arrival | Hold position | Step aside for movers, return home |
| Counter-flow | Side rule forms lanes | — |

Optional parts: `FlowRouteGuidance` (default) or `PathGuidance` for global steering, and `DensityCostModel`, which
feeds crowding back into the route costs. Every built-in strategy changes its options live with `configure()`.

The crowd scene of the [interactive demo](https://leptoquark1.github.io/openage-pfadfinder/) simulates every
configuration: its crowd panel switches each part and changes each option while the crowd runs.

## Documentation

Details are in the [crowd documentation](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/CROWD.md):

- [API reference](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/API.md#crowd-plugin)
- [How a tick works](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/CROWD.md#how-a-tick-works)
- [Strategies, built-in strategies and defaults](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/CROWD.md#strategies)
- [Congestion and the cost fields](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/CROWD.md#congestion-and-the-cost-fields)
- [Determinism and lockstep](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/CROWD.md#determinism)
- [Snapshots](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/CROWD.md#snapshots)
- [Custom strategies](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/CROWD.md#extending)
- [Benchmarks](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/BENCHMARK.md#crowd)

## Development

See [`@leptoquark1/openage-pfadfinder`](https://github.com/leptoquark1/openage-pfadfinder)
