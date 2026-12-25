# API Reference

Everything is imported from the package entry point `@leptoquark1/openage-pfadfinder`: all pathfinding classes, fields, graph types and helpers, plus the types/enums used in requests & results, constants, bit ops, coordinate and cost-map helpers. The crowd plugin `@leptoquark1/openage-pfadfinder-crowd` follows in [Crowd plugin](#crowd-plugin).

Coordinates are `{ ne, se }` tile deltas (`ne` = east/west axis, `se` = south/north axis), matching openage. Cells are indexed row-major: `idx = ne + se * size`.

## Contents

1. [Quick start](#quick-start)
2. [`Pathfinder`](#pathfinder)
3. [Routing: `FlowRoute`, `FlowStep`](#routing-flowroute-flowstep)
4. [Portal graph](#portal-graph)
5. [Graph: `Grid`, `Sector`, `Portal`](#graph-grid-sector-portal)
6. [Core fields: `CostField`, `IntegrationField`, `FlowField`, `Integrator`](#core-fields-costfield-integrationfield-flowfield-integrator)
7. [Field cache](#field-cache)
8. [Path results](#path-results)
9. [Internal utilities (deprecated exports)](#internal-utilities-deprecated-exports)
10. [Shared types, constants and helpers](#shared-types-constants-and-helpers)
11. [Crowd plugin](#crowd-plugin)

## Quick start

```typescript
import { Pathfinder, Grid, Sector, CostField, COST_MIN, COST_IMPASSABLE } from '@leptoquark1/openage-pfadfinder';

const grid = new Grid(0, { width: 4, height: 4 }, 10); // 4×4 sectors of 10×10 cells
let id = 0;
for (let sy = 0; sy < 4; sy++) {
  for (let sx = 0; sx < 4; sx++) {
    const cf = new CostField(10);
    cf.setCosts(new Uint8Array(100).fill(COST_MIN));
    grid.addSector(new Sector(id++, { x: sx, y: sy }, cf));
  }
}
grid.initPortals();      // create portals between adjacent sectors
grid.initPortalNodes();  // build the portal graph (exits + A* node data)

const pathfinder = new Pathfinder();
pathfinder.addGrid(grid);

const path = pathfinder.getPath({ gridId: 0, start: { ne: 2, se: 3 }, target: { ne: 35, se: 28 } });
// path.result === PathResult.FOUND (0), path.waypoints: [{ ne, se }, ...]

// or get the shared flow fields for a group of units following the same route:
const route = pathfinder.getFlowRoute({ gridId: 0, start: { ne: 2, se: 3 }, target: { ne: 35, se: 28 } });
const nextCell = route?.next(12, 10); // where a unit standing on (12, 10) should step to
```

## `Pathfinder`

The main interface. Holds registered grids and coordinates both stages of pathfinding (portal A* over sectors, then flow fields per sector).

| Member | Signature | Description |
| ------ | --------- | ----------- |
| `constructor(options?)` | `(options?: PathfinderOptions)` | Create an empty pathfinder. `options.maxPortalFields` and `options.maxTargetFields` bound the fields it caches over all its grids (see `Integrator`); without them the cache grows with the portals the routes pass. |
| `addGrid` | `(grid: Grid): void` | Register a grid for lookups by id. |
| `getGrid` | `(id: GridId): Grid \| undefined` | Look up a registered grid. |
| `getPath` | `(request: PathRequest): Path` | Plan a path and walk the flow fields once, returning waypoints (start cell, one per direction change, target). Returns `PathResult.NOT_FOUND` or `OUT_OF_BOUNDS` on failure; an unreachable target yields no route rather than a partial one. Throws a `RangeError` for fractional coordinates; convert positions with `Math.floor()` first. |
| `getFlowRoute` | `(request: PathRequest): FlowRoute \| null` | Plan without walking: returns the shared flow fields of the route, so many units can follow it via `route.next()`. Returns `null` when there is no route; throws like `getPath`. |
| `getCachedFieldCount` | `(): number` | Number of entries in the pathfinder's field cache (integration + flow field pairs per portal-sector pair). |
| `getCachedTargetFieldCount` | `(): number` | Number of cached field pairs towards target cells. |

## Routing: `FlowRoute`, `FlowStep`

A `FlowRoute` holds the per-sector flow fields of one planned route, from start sector through every transit sector to the target. Many units can follow it at once — no path planning per unit.

```typescript
interface FlowStep {
  readonly sector: Sector;
  readonly flowField: FlowField;
}

class FlowRoute {
  getTarget(): TileDelta;             // route target in global coordinates
  getSteps(): readonly FlowStep[];    // sectors with their fields, start → target (e.g. for rendering)
  getSectorIds(): SectorId[];         // sector ids along the route, start → target
  next(ne: number, se: number): TileDelta | null;  // cell to step to from a unit on the route
  nextAlongFlow(ne: number, se: number): TileDelta | null;  // like next(), but never the straight-sight jump to the target
  walk(start: TileDelta): Path;       // follow the fields once, emitting waypoints (same as Pathfinder.getPath)
}
```

- `next()` returns the target itself when it is in clear straight sight (string-pulling), and `null` at the target, outside the route's sectors, or on cells the route does not reach. A sector may appear in several steps if the route leaves and re-enters it around a wall; the first step whose field reaches the cell wins.
- `walk()` emits a waypoint at each direction change and stops once the target is in straight sight (LOS-flagged cell).
- Treat the flow fields of `getSteps()` as read-only. They are the pathfinder's cached fields, shared by every route through the same portal (`Integrator.getPortalShared()`) or to the same target (`Integrator.getTargetShared()`).

```typescript
function isLineWalkable(grid: Grid, fromNe, fromSe, toNe, toSe): boolean;
// true when the straight line between the centers of two global cells crosses passable cells only;
// touching a corner counts as crossing both cells next to it (the start cell itself is not tested)
```

## Portal graph

```typescript
interface PortalStarResult {
  readonly found: boolean;      // a target portal was reached
  readonly portals: Portal[];   // best portal chain (empty if not found)
  readonly partial: boolean;    // true when the chain stops short of any target portal
}

function portalAStar(
  grid: Grid,
  startPortals: Portal[],       // all portals bordering the start sector (entry side = start sector)
  targetPortals: Portal[],      // all portals bordering the target sector
  nodeMap: Map<PortalId, PortalNode>, // from grid.getPortalMap()
  targetPosGlobal: TileDelta,   // heuristic goal in global coordinates
  startSectorId: SectorId,
  startPosGlobal?: TileDelta,   // optional: refines the first-step heuristic
  legCosts?: PortalLegCosts,    // optional: costs of the first and last leg; default: distance
): PortalStarResult;

interface PortalLegCosts {      // in the unit of the exit tables
  startToPortal?(portal: Portal): number;
  portalToTarget(portal: Portal): number;
}
```

A* on the portal graph with a Euclidean heuristic (`round(euclidean × 10)`). The costs between portals come from the sectors' exit tables, see [Portal costs](#portal-costs). Search state is kept in lightweight wrappers. While a search runs, each reached `PortalNode` refers to its wrapper in `search`; the reference is cleared at the end. If no target is reachable, the closest node's backtrace is returned with `partial: true`.

### `PortalNode`

A* search data for one portal, pre-built by `grid.initPortalNodes()`.

| Member | Description |
| ------ | ----------- |
| `constructor(portal)` / `constructor(portal, entrySector, prev, pastCost, heuristicCost)` | Two overloads: bare node (from the grid) or search-state wrapper (deprecated). |
| `portal` | The portal. |
| `entrySector`, `currentCost`, `heuristicCost`, `futureCost`, `wasBest`, `prevPortal` | Deprecated: the search keeps its state in `search`. |
| `search` | This node's state while `portalAStar()` runs; `undefined` between searches. |
| `exits: Map<SectorId, Map<PortalId, number>>` | Cost to each reachable exit portal, per side of this portal (two portals between the same sectors are exits of each other on both sides at different distances). Read-only and built fresh on every read from the sectors' exit tables (see `Sector.connectExits()`); for inspection, A* reads the tables directly. |
| `initExits(nodeMap)` | Limit the exits to portals with a node in `nodeMap`; before the first call a node has no exits. Called by the grid. |
| `getExits(sectorId)` | Exit costs for one side, restricted to portals in the node map given to `initExits()`. |
| `generateBacktrace()` | Deprecated: use `portals` of the `portalAStar()` result. |
| `static distanceCost(a, b)` / `static heuristicCost(a, b)` | `round(euclidean × 10)`. |
| `static localToGlobal(grid, sectorId, localNe, localSe)` | Sector-local → global tile coordinates. |

## Graph: `Grid`, `Sector`, `Portal`

### `Grid`

A rectangular collection of square sectors plus the portal graph between them. Coordinates on a grid are **global** (whole-map) cell indices; sector fields use **local** coordinates.

```typescript
new Grid(id, size: Size2s, sectorSize: number, options?: GridOptions);   // empty grid, add sectors later
new Grid(id, size: Size2s, sectors: Sector[], options?: GridOptions);    // grid pre-filled with sectors

interface GridOptions {
  portalCosts?: PortalCosts;   // 'distance' (default) | 'terrain', see "Portal costs"
}
```

| Member | Description |
| ------ | ----------- |
| `getId()` / `getSize()` / `getSectorSize()` | Id (sector count `{ width, height }`), sector edge length in cells. |
| `getSectors()`, `addSector(sector)` | Access/append sectors. Sectors are indexed by their position; `addSector()` and the constructor throw a `RangeError` unless sectors come row by row. |
| `getSector(x, y)` / `getSector(id)` | Look up a sector by grid position or id (overloads). By id it is a direct lookup when a sector's id is its index (`id = x + y * width`, as `buildGrid()` numbers them); other ids are found by a search over all sectors. |
| `getSectorPosition(sectorId)` | Sector's `{ x, y }` in the grid; for an id without a sector, the position of that index. |
| `getSectorAt(globalNe, globalSe)` | Sector containing a global cell; `undefined` outside the map. |
| `globalToLocal(globalNe, globalSe)` | → `{ sectorX, sectorY, localNe, localSe }`. |
| `initPortals()` | Create portals on every internal edge between adjacent sectors and connect their exits (call once after all sectors are added). |
| `initPortalNodes()` | Build the `PortalNode` graph (`getPortalMap()`) with populated exits; required before A*. |
| `rebuildPortals(dirtySectors): Set<SectorId>` | Recreate portals around changed sectors and flood-fill fresh exits (e.g. after a wall appeared/disappeared). Returns the sector ids whose portal sets changed. |
| `rebuildPortalNodes(changedSectors?)` | Sync the `PortalNode`s after `rebuildPortals()`: drop nodes of vanished portals, add nodes for new ones, recompute exit data; surviving nodes keep their identity. Given the sectors `rebuildPortals()` returned, only the nodes of their portals are touched (a node's exits lie in its portal's two sectors); without them, or while the grid never built its portal graph (`initPortalNodes()`), all nodes are refreshed. |
| `updateCosts(changes: { ne, se, cost }[]): Set<SectorId>` | High-level dynamic map edit at global coordinates: applies the changes to sector cost fields (bumping their versions so cached fields are invalidated), rebuilds portals of touched sectors and refreshes the portal nodes of the changed sectors. Returns sectors whose portals changed; out-of-bounds cells are ignored. Throws a `RangeError` before any change when a coordinate is not an integer or a cost is not an integer from 0 to 255. Each call rebuilds the touched sectors' portals, so pass changes that happen together in one call. |
| `renumberPortals(): Map<PortalId, PortalId>` | Give every portal the id a fresh build from the same costs would (`initPortals()` order: sector by sector, row by row, the edge below before the edge to the right, by position). Portal nodes keep their identity under the new ids, in `initPortalNodes()` order, in the same map; nodes of portals no longer in a sector are dropped. Later portals continue after the last id. Returns the changed ids, old → new. Optional: routes do not depend on ids. Portals of sectors shared with another grid change for that grid too. |
| `getPortalCosts(): PortalCosts` | The option the grid was built with. |
| `refreshPortalCosts(sectorIds: Iterable<SectorId>)` | Recompute the portal costs of these sectors from their cost fields, without a portal rebuild. For cost fields written directly, e.g. with `CostField.setCosts()`; the write must not change which cells are passable. Does nothing for `'distance'` costs. `updateCosts()` and `rebuildPortals()` already include it. |
| `getPortalMap()` | The `Map<PortalId, PortalNode>` used by A*. |
| `getTotalCells()` | Whole-map dimensions in cells (`sectors × sectorSize`). |

#### Portal costs

`portalCosts` decides what a walk from one portal to another inside a sector costs in the portal search, and thereby which sectors a route passes:

| Value | Cost between two portals of a sector | Properties |
| ----- | ------------------------------------ | ---------- |
| `'distance'` (default) | `round(euclidean × 10)` between the entry centers | Ignores terrain: a swamp costs as much as a road |
| `'terrain'` | Cells on the cheapest 4-connected way between the entry centers, both included, × 10 | Routes avoid expensive sectors; building and updating a sector takes longer |

Mean route cost relative to an optimal search, on random 96×96 maps (`test/integration/route-quality.test.ts`; 1.00 is optimal):

| Map | Sector size | `'distance'` | `'terrain'` |
| --- | ----------: | -----------: | ----------: |
| Open | 16 | 1.13 | 1.13 |
| 15 % walls | 8 | 1.10 | 1.10 |
| 15 % walls | 16 | 1.07 | 1.08 |
| Terrain | 8 | 3.11 | 1.91 |
| Terrain | 16 | 1.98 | 1.79 |
| Terrain and 10 % walls | 16 | 2.39 | 1.35 |

`'terrain'` costs time. With sectors of 16×16 cells and 15 % walls, `updateCosts()` takes about 7 times as long (0.29 instead of 0.04 ms for 10 single changes on a 32×32 map). Planning searches more portals, because the distance heuristic underestimates the way over terrain: a repeated request takes 123 instead of 15 µs on a 256×256 map and 23 instead of 14 µs on a 64×64 map. `pnpm benchmark main --terrain` measures it.

Both modes find a route to the same cells. The way from the start to the first portal and from the last portal to the target counts in the same unit as the ways between portals. With `firstLegCosts: 'distance'` in the `PathRequest`, the first one counts as distance on a `'terrain'` grid too. The crowd package does this: with congestion costs, agents in a jam otherwise turn around. Grids that share sectors also share their portal costs; the grid that updated a sector last decides.

### `Sector`

```typescript
new Sector(id: SectorId, position: Vector2s, costField: CostField);
getId(), getPosition(), getCostField();          // id, grid position { x, y }, the sector's field
getPortals(): Portal[];                          // portals in edge order: top, left, bottom, right; along an edge by position
addPortal(portal), removePortal(portal): boolean // addPortal() inserts at the portal's place in edge order
findPortals(                                     // portals on the shared edge with a neighbor
  other: Sector,
  direction: PortalDirection,
  nextId: PortalId | (() => PortalId),           // first id, or an allocator called once per new portal
  reuse?: readonly Portal[],                     // existing portals to return again when they span a found range
): Portal[]
getAreas(): Uint16Array | Int32Array;            // area id per local cell: 4-connected passable cells share one (from 1), walls have 0
connectExits(portalCosts?: PortalCosts);         // make portals exits of each other when their entry cells share an area, with their costs in one table per sector
```

`getAreas()` answers whether two cells of a sector reach each other inside it: they do exactly when they have the same area. The labels are computed on first use and again after the cost field changed (by its version), so asking is an array read; `connectExits()` and the pathfinder use them. Do not write to the returned array.

#### Portal ids with `findPortals`

`findPortals` scans the shared edge and returns one portal per contiguous passable range, in edge order. Only **new** portals take an id:

- A range that one of the `reuse` portals already spans (`Portal.spans`) returns that same portal object, with its id and exits, and uses no id.
- Every other range becomes a new `Portal`. With a number as `nextId` the new portals are numbered `nextId, nextId + 1, …`; with a function, it is called once per new portal.

The return value does not say how many ids were used. Portals from `reuse` come back as they are, and with a number you cannot tell how far numbering got. So when several calls must not hand out the same id, pass an allocator rather than a number:

```typescript
let nextPortalId = 0;
const allocate = () => nextPortalId++;

// first build: every range is new
const portals = sector.findPortals(right, PortalDirection.EAST_WEST, allocate);

// after the cost fields changed: keep the portals that still span the same range
const old = sector.getPortals().filter(p => p.getExitSector(sector.getId()) === right.getId());
const updated = sector.findPortals(right, PortalDirection.EAST_WEST, allocate, old);
// in `updated`: portals from `old` are kept, new ranges have fresh ids,
// portals from `old` that are missing no longer exist on this edge.
```

When you need which parameter:

| Situation | `nextId` | `reuse` |
| --------- | -------- | ------- |
| Single call, or ids do not matter (tests, one-off scans) | number | — |
| Several calls with ids that must stay unique (whole grid, repeated rebuilds) | allocator | — |
| Recompute an edge after a cost change and keep unchanged portals (identity, exits, cached fields) | allocator | old portals of that edge |

`Grid.initPortals()` and `Grid.rebuildPortals()` use one shared allocator for this, so code that builds grids through `Grid` needs no changes.

#### Portal order

A sector lists its portals in edge order whatever the order they were added in, and `connectExits()` lists exits the same way. A* visits portals in list order and breaks ties by it, so a grid changed step by step (`updateCosts()`, `rebuildPortals()`) plans exactly the routes a grid built from scratch from the same costs does. Portal ids still differ between the two; nothing orders by id. So saving the costs and calling `buildGrid()` on load reproduces the routes. When the ids themselves must match too, e.g. for state hashes or saved portal ids, `grid.renumberPortals()` gives every portal the id a fresh build would.

**Migrating:** existing calls with a number keep working unchanged. Code that called `findPortals` with a number and then counted ids itself (`nextId += found.length` or `nextId++` per portal) should pass an allocator and drop the counting. Code that matched the result against old portals with `matches()` and threw the fresh copies away should pass the old portals as `reuse` and use the result directly:

```typescript
// before
const found = sector.findPortals(other, dir, nextId);
nextId += found.length;                          // also uses up ids for copies that get thrown away
const result = found.map(p => old.find(o => o.matches(p)) ?? p);

// after
const result = sector.findPortals(other, dir, () => nextId++, old);
```

### `Portal`

A bidirectional gateway covering one full shared edge between two adjacent sectors.

```typescript
new Portal(id, sector0, sector1, direction: PortalDirection, cellStart: TileDelta, cellEnd: TileDelta);
// cellStart/cellEnd are the local coordinates of the covered edge cells (start → end along the portal's axis)
// the portal copies them into four numbers; it keeps no TileDelta objects

getId(), getDirection();
getConnected(sectorId): Portal[];   // portals reachable inside that sector, in its portal order (a fresh array per call)
getExits(sectorId): Portal[];       // same as getConnected (set by Sector.connectExits)
setExits(sectorId, exits);          // deprecated: gives this side a table of its own; Sector.connectExits() sets all at once
getExitSector(sectorId): SectorId;
matches(other: Portal): boolean;    // same sectors, direction and cell range (id-independent comparison for rebuilds)
spans(sector0, sector1, direction, cellStart, cellEnd): boolean;  // same check against a bare range, before a portal exists for it

// entry/exit geometry in the local frame of `sectorId` (start → end along the portal's axis),
// derived from the stored range on every call, a new object each time:
getEntryStart/getEntryCenter/getEntryEnd(sectorId): TileDelta  // where a route enters this sector through the portal
getExitStart/getExitCenter/getExitEnd(sectorId): TileDelta     // where it leaves towards the other sector
getExitRangeKey(sectorId): CacheKey  // key of the portal's cells in the sector entered from `sectorId`; same range, same key
```

## Core fields: `CostField`, `IntegrationField`, `FlowField`, `Integrator`

### `CostField`

Per-cell movement cost for one square sector (edge length `size`). Values are `0..255`; only `COST_IMPASSABLE` (255) blocks movement, and a cost of 0 is passable and counts as `COST_MIN` (1) in the integrated cost.

| Member | Description |
| ------ | ----------- |
| `new CostField(size)` | All cells start at `COST_MIN` (1, passable). |
| `getSize()` | Edge length in cells. |
| `getCost(pos: TileDelta)` / `getCost(x, y)` / `getCost(idx)` | Cost overloads. |
| `getCosts(): Uint8Array` | The raw backing array (live view — prefer the setters). |
| `setCost(...)` | Same three overloads; bumps the field version on every call, also when the cost stays the same. |
| `setCosts(cells: Uint8Array)` | Replace all cells from a same-sized buffer (bumps version once). |
| `isImpassable(idx)` | Cost ≥ `COST_IMPASSABLE`. |
| `getVersion()` / `isDirty(sinceVersion)` | Monotonic change counter used for cache invalidation. |

### `IntegrationField`

Accumulated cost from the target, per cell: `Uint16Array` costs + `Uint8Array` flags (`INTEGRATE_LOS_MASK`, `INTEGRATE_TARGET_MASK`, `INTEGRATE_FOUND_MASK`, `INTEGRATE_WAVEFRONT_BLOCKED_MASK`). Unreachable cells hold `INTEGRATED_COST_UNREACHABLE` (65535).

| Member | Description |
| ------ | ----------- |
| `new IntegrationField(size)` | Empty field. |
| `getSize()` | Edge length. |
| `getCost(idx)`, `getFlags(idx)`, `getCosts(): Uint16Array`, `getFlagsArray(): Uint8Array` | Raw accessors (live views). |
| `reset()` / `clone()` | Clear to initial state / deep copy (used by the cache's copy-on-read semantics). |
| `resetDynamicFlags()` | Deprecated. Clear LOS/wavefront flags but keep costs — cached portal fields are stored in this state. |
| `integrateLos(costField, target): number[]` | Phase 1: wavefront + Bresenham shadowcasting; marks reachable cells with the LOS flag and returns the blocked wavefront for cost integration. |
| `integrateLosPortal(costField, other, otherSectorId, portal, target)` | Same for a sector entered through a portal: the LOS/wavefront flags of the portal cells are taken over from the neighboring sector's integration field (`other`), and the wave starts from the portal cells that see the target. `target` is in this sector's local frame and may lie outside it. On its own it only reaches cells in sight of the target, so run it on a field `integrateCostPortal()` has filled, as `Integrator.integratePortal()` does. |
| `integrateCost(costField, target)` | Phase 2 without LOS: Dijkstra-like 4-connected cost accumulation from the target. |
| `integrateCostPortal(costField, otherSectorId, portal)` | Same with the portal boundary seeded from the neighbor's costs. |
| `integrateCostFromWavefront(costField, startCells)` | Phase 2 continuing from an existing (LOS) wavefront — avoids re-scanning blocked cells. |

### `FlowField`

Per-cell direction toward the lowest-cost neighbor: one byte per cell with a 4-bit `FlowDir` in the low nibble and flags (`FLOW_PATHABLE_MASK`, `FLOW_LOS_MASK`, `FLOW_TARGET_MASK`) in the high nibble. Diagonals are only offered when both adjacent cardinals are passable (no corner cutting).

| Member | Description |
| ------ | ----------- |
| `new FlowField(size)` | Empty field. |
| `constructorFromIntegration(integrationField)` | Deprecated: use `build(integrationField)`. |
| `getSize()` | Edge length. |
| `getCell(idx)` / `getCell(x, y)`, `getCells(): Uint8Array` | Raw cell access (live view). |
| `getDir(idx): FlowDir` | Direction nibble only. |
| `build(integrationField)` | Gradient-descent build over the integration costs. |
| `buildPortal(integrationField, other, otherSectorId, portal)` | Build with fixed flow directions on the portal cells pointing into the connected sector. |
| `reset()` / `clone()` | Clear to `FLOW_INIT` / deep copy. |
| `resetDynamicFlags()` | Deprecated. Clear LOS flags (cached portal fields are stored without them). |
| `transferDynamicFlags(integrationField)` | Copy the integration field's LOS marks onto this flow field. |

### `Integrator`

Orchestrates cost → integration → flow with a `FieldCache`.

```typescript
interface IntegrationFlowPair {
  readonly integrationField: IntegrationField;
  readonly flowField: FlowField;
}

interface IntegratorOptions {
  readonly maxPortalFields?: number;   // portal fields kept over all cost fields, least recently used dropped first
  readonly maxTargetFields?: number;   // target fields kept over all cost fields, on top of MAX_TARGETS per cost field
}

class Integrator {
  constructor(options?: IntegratorOptions);
  getCachedFieldCount(): number;       // portal fields
  getCachedTargetFieldCount(): number; // target fields
  integrate(costField, target: TileDelta, withLos = true): IntegrationField;      // no cache
  integratePortal(costField, other, otherSectorId, portal, target, withLos = true); // no cache; costs from the whole portal, LOS marks on top
  build(integrationField): FlowField;                                             // no cache
  buildPortal(integrationField, other, otherSectorId, portal, _withLos = true);   // no cache
  get(costField, target: TileDelta, withLos = true): IntegrationFlowPair;         // integration + flow, no cache
  getPortal(costField, other, otherSectorId, portal, target, withLos = true): IntegrationFlowPair;
  getPortalShared(costField, other, otherSectorId, portal, target): IntegrationFlowPair; // the cached fields themselves, read-only
  getTargetShared(costField, target: TileDelta): IntegrationFlowPair;             // cached fields towards a cell, with LOS, read-only
}
```

`getPortal()` and `getPortalShared()` are the cached variants. Every cost field gets its own cache, held weakly, so grids never share entries and a replaced grid's cache is released with it. Within a cost field, entries are keyed by the portal's cell range and the sector it is entered from, not by the portal id. Once a cost field has been modified, its whole cache is cleared.

The cached fields hold costs and directions only, integrated from the whole portal without line of sight: that part depends on nothing but the cost field and the portal's cells. Line of sight also depends on `target` and `other`, so `withLos` adds its marks to the returned fields, never to the cached ones. One entry therefore serves requests with and without LOS, and a request gets the same fields whether or not they were cached. `getPortal()` always returns clones (**copy-on-read**), so callers may mutate them freely.

`getPortalShared()` returns the cached fields themselves, without line of sight and without copying. They are shared with the cache and every other caller: anything written to them shows up in later requests, so only read them. The pathfinder uses it for the start and transit sectors of its routes.

`getTargetShared()` does the same for the fields towards a target cell, with line of sight, so units heading for one cell share them. Each cost field keeps the fields of its `FieldCache.MAX_TARGETS` (4) most recently used targets; like portal fields they are dropped once the cost field changes. The pathfinder uses it for the target sector of its routes.

**Bounds.** Without options, the portal fields grow with the portals routes pass, and the target fields with the cost fields routes end in, over every grid of the integrator. `maxPortalFields` and `maxTargetFields` bound each kind over all cost fields together; beyond a bound the least recently used pair is dropped. A dropped field is computed again on its next use and comes out the same, so routes do not change, only planning gets slower when a bound is below the fields in use. Both take a non-negative integer or `Infinity` (unbounded); anything else throws a `RangeError`. With sector size 16, a pair takes about 0.9 KB, plus about 0.1 KB for the bookkeeping of a bound. A bound holds its fields strongly: the fields of a grid no longer in use are released once newer fields push them out.

## Field cache

```typescript
interface CacheEntry {
  readonly integrationField: IntegrationField;
  readonly flowField: FlowField;
  costFieldVersion: number;   // version of the cost field at cache time (dirty tracking)
}

class FieldCache {
  version: number;            // cost field version the contents belong to (set by the owner)
  static readonly MAX_TARGETS: number;  // target fields kept, least recently used dropped first
  add(key, entry), evict(key): boolean, get(key);
  getTarget(cell), addTarget(cell, entry);  // fields towards a target cell, by its index; addTarget returns the entry it dropped
  evictTarget(cell): boolean;
  portalEntries(), targetEntries();          // iterators over the held entries, by key / by cell
  clear();                    // portal and target fields
  get size(): number;         // portal fields
  get targetCount(): number;  // target fields
  // deprecated, use get(key):
  isCached(key), getIntegrationField(key), getFlowField(key);
  getCostFieldVersion(key), setCostFieldVersion(key, version);
}

function makeCacheKey(portalId: number, sectorId: number): CacheKey; // deprecated; "portalId:sectorId"
```

`FieldCache` does no validation itself, and keys are only unique within one cost field: use one cache per cost field and check versions before reuse, as `Integrator` does. Cached fields are stored with dynamic flags cleared (LOS, wavefront) — they must be recomputed on reuse, which `Integrator.getPortal()` does.

## Path results

Result of a `getPath` / `walk` call. Waypoints include the start and target cells plus one per direction change; consumers interpolate between them.

```typescript
function makePath(result: PathResult, waypoints: Waypoint[] = []): Path;
function pathFound(waypoints: Waypoint[]): Path;
function pathNotFound(): Path;            // { result: NOT_FOUND, waypoints: [] }
function pathOutOfBounds(): Path;         // { result: OUT_OF_BOUNDS, waypoints: [] }
```

## Internal utilities (deprecated exports)

### `BinaryHeap<T>`

Generic binary min-heap. Ordering is ascending by `priority`; an item may only be pushed once while present — re-pushing acts like a priority update.

```typescript
new BinaryHeap<T>();
get size(): number;  get isEmpty(): boolean;
push(item: T, priority: number): void;   // or updates the priority of a live item
pop(): T | undefined;                    // remove and return the min item
peek(): T | undefined;                   // min item without removing
updatePriority(item: T, priority: number): boolean;
has(item: T): boolean;  getPriority(item: T): number | undefined;
clear(): void;
```

### `bresenhamLine`

Modified Bresenham line from a corner point to the field edge, away from the target — used for LOS shadowcasting (cells blocked by obstacle corners). Port of openage's `IntegrationField::bresenhams_line()`.

```typescript
function bresenhamLine(target: TileDelta, cornerX: number, cornerY: number, size: number): number[];
// returns cell indices along the ray
```

## Shared types, constants and helpers

Everything below is importable from `@leptoquark1/openage-pfadfinder`.

### Types & enums

| Type | Description |
| ---- | ----------- |
| `PathRequest` | `{ gridId: GridId, start: TileDelta, target: TileDelta, firstLegCosts?: PortalCosts }` — input to `getPath`/`getFlowRoute`; for `firstLegCosts`, see [Portal costs](#portal-costs). |
| `Waypoint` / `TileDelta` | `{ ne: number, se: number }`. |
| `Path` | `{ result: PathResult, waypoints: Waypoint[] }`. |
| `Size2s`, `Vector2s` | `{ width, height }`, `{ x, y }`. |
| `GridId`, `SectorId`, `PortalId` | Numeric id aliases. |
| `CacheKey` | String (`"portalId:sectorId"`). |
| `PathResult` | Enum: `FOUND = 0`, `NOT_FOUND = 1`, `OUT_OF_BOUNDS = 2`. |
| `FlowDir` | Enum of the 8 directions (4-bit values): `NORTH_EAST = 0x00`, `EAST = 0x01`, `SOUTH_EAST = 0x02`, `SOUTH = 0x03`, `SOUTH_WEST = 0x04`, `WEST = 0x05`, `NORTH_WEST = 0x06`, `NORTH = 0x07`. |
| `PortalDirection` | Enum: `NORTH_SOUTH = 0`, `EAST_WEST = 1` (the portal's axis). |

### Constants

| Constant | Value | Meaning |
| -------- | ----- | ------- |
| `COST_INIT` | `0` | Zero cost; counts as `COST_MIN` in the integrated cost. New cost fields start at `COST_MIN`. |
| `COST_MIN` | `1` | Cheapest passable cost. |
| `COST_MAX` | `254` | Most expensive passable cost. |
| `COST_IMPASSABLE` | `255` | Blocked. |
| `INTEGRATED_COST_START` | `0` | Cost at the target cell. |
| `INTEGRATED_COST_UNREACHABLE` | `65535` | Unreachable cell sentinel (Uint16 max). |
| `INTEGRATE_LOS_MASK` | `0x20` | Cell has line of sight to the target. |
| `INTEGRATE_TARGET_MASK` | `0x40` | The target cell itself. |
| `INTEGRATE_FOUND_MASK` | `0x02` | Reached during integration. |
| `INTEGRATE_WAVEFRONT_BLOCKED_MASK` | `0x04` | Wavefront stopped here (blocked). |
| `FLOW_INIT` | `0` | Unset flow cell. |
| `FLOW_DIR_MASK` | `0x0f` | Direction nibble mask. |
| `FLOW_FLAGS_MASK` | `0xf0` | Flag bits mask. |
| `FLOW_PATHABLE_MASK` | `0x10` | Cell is passable in the flow field. |
| `FLOW_LOS_MASK` | `0x20` | Target in straight sight from this cell (string-pulling point). |
| `FLOW_TARGET_MASK` | `0x40` | The target cell. |

### Bit ops

```typescript
hasFlag(value: number, mask: number): boolean;
setFlag(value: number, mask: number): number;
clearFlag(value: number, mask: number): number;
toggleFlag(value: number, mask: number): number;
```

### Coordinate helpers

```typescript
tileToIndex(delta: TileDelta, size: number): number;   // ne + se * size
xyToIndex(x: number, y: number, size: number): number;
indexToX(idx: number, size: number): number;           // idx % size
indexToY(idx: number, size: number): number;           // floor(idx / size)
makeTileDelta(ne: number, se: number): TileDelta;
tileDistance(a: TileDelta, b: TileDelta): number;      // Manhattan distance
tileEuclidean(a: TileDelta, b: TileDelta): number;     // Euclidean distance
```

### Cost-map helpers

For applications that keep their map as one global cost array (`costs[ne + se * width]`).

```typescript
// Build a Grid (with sectors, portals and portal nodes initialized) from a global cost map.
// size is in cells and must be a multiple of sectorSize (a positive integer) on both axes; throws otherwise.
// Sector sizes above 16 can exceed the integrated cost limit on long detours over expensive terrain.
buildGrid(costs: Uint8Array, size: Size2s, sectorSize: number, gridId?: GridId, options?: GridOptions): Grid;

// 4-connected flood fill over passable cells; mask with 1 per reachable cell,
// all zeros if `start` is impassable or out of bounds.
reachableFrom(costs: Uint8Array, size: Size2s, start: TileDelta): Uint8Array;

// The reachable-from-`from` cell closest (Euclidean) to `target`; `target` itself when
// reachable, null when nothing is reachable. Ties go to the cell closer to `from`. O(width × height).
nearestReachable(costs: Uint8Array, size: Size2s, from: TileDelta, target: TileDelta): TileDelta | null;
```

## Crowd plugin

Everything below is imported from `@leptoquark1/openage-pfadfinder-crowd`. Concepts, defaults and the tick order are in [CROWD.md](CROWD.md); this section lists the signatures. Lengths are in cells, times in seconds, velocities in cells/s. Cell `(ne, se)` covers `[ne, ne + 1) × [se, se + 1)`.

### `CrowdSimulation`

A crowd on one grid of a pathfinder, advanced in fixed timesteps.

| Member | Signature | Description |
| ------ | --------- | ----------- |
| `constructor` | `(pathfinder: Pathfinder, gridId: GridId, options: CrowdOptions)` | Throws `RangeError` for an unknown grid, an invalid `timestep`, `math` or tuning option. |
| `restore` (static) | `(pathfinder, gridId, options: CrowdOptions, snapshot: Uint8Array): CrowdSimulation` | Build a simulation that continues a snapshot bit-identically. Throws `SnapshotError` on mismatching options, map size or terrain and restores the grid costs. |
| `timestep` | `readonly number` | The fixed timestep. |
| `tick` | `get number` | Ticks run so far. |
| `agentCount` | `get number` | Number of agents. |
| `agents` | `get AgentView` | Read-only view by dense index (ascending id). |
| `navigation` | `get NavigationView` | The map as the simulation sees it. |
| `density` | `get DensityFieldView \| undefined` | Density of the congestion model, if it has one. |
| `options` | `get Required<CrowdTuning>` | Current values of `configure()`. |
| `configure` | `(options: CrowdTuning): void` | Change tuning options while running; an invalid one throws and changes nothing. |
| `addAgent` | `(params: AgentParams): AgentId` | Add an agent; a position in a wall moves to the nearest free cell. Ids are never reused. |
| `removeAgent` | `(id): boolean` | False if the agent does not exist. |
| `hasAgent` | `(id): boolean` | |
| `setGoal` | `(id, goal: TileDelta \| null, target?: Readonly<Vec2>): void` | `null` turns the agent `IDLE`. Without `target`, the target assigner chooses one at the next `step()` or `plan()`. |
| `setMaxSpeed` | `(id, maxSpeed: number): void` | Takes effect on the next tick. |
| `teleport` | `(id, position: Readonly<Vec2>): void` | Move instantly, out of walls; keeps velocity and goal and replans. |
| `getPosition` / `getVelocity` / `getTarget` / `getHome` | `(id, out?: Vec2): Vec2` | Copies, into `out` when given. |
| `getState` | `(id): AgentState` | |
| `hasArrived` | `(id): boolean` | `ARRIVED`, or `YIELDING` with a goal. |
| `forEachNeighbor` | `(id, radius, cb: (neighbor: AgentId, distance: number) => void): void` | Other agents within `radius`, ascending id; the callback may change the crowd. |
| `applyTerrain` | `(changes: readonly CostChange[]): void` | Change terrain costs; use it instead of `Grid.updateCosts()` while congestion holds surcharges. Routes through changed sectors are replanned at once. Throws a `RangeError` before any change when a coordinate is not an integer or a cost is not an integer from 0 to 255. |
| `plan` | `(): void` | Plan routes for every agent with a goal without moving or advancing the tick. |
| `step` | `(): void` | Advance by one `timestep`. |
| `snapshot` | `(): Uint8Array` | Complete state; throws `SnapshotError` when the guidance or congestion model cannot save state. |
| `stateHash` | `(): number` | FNV-1a hash over ids, positions, velocities and states. |
| `dispose` | `(): void` | Remove every agent, route and surcharge; the simulation is unusable afterwards. |

### `CrowdOptions`, `CrowdTuning`, `crowdPresets`

| Option | Type | Default | Description |
| ------ | ---- | ------- | ----------- |
| `timestep` | `number` | required | Seconds per `step()`. |
| `guidance` | `GuidanceProvider` | `FlowRouteGuidance` | Global guidance. |
| `preferredModifiers` | `readonly PreferredVelocityModifier[]` | `[new SideRule()]` | Applied in order. |
| `solver` | `VelocitySolver` | `new SocialForceSolver()` | |
| `targets` | `TargetAssigner` | `new CellCenterTargets()` | |
| `arrival` | `ArrivalBehavior` | `new HoldPosition()` | Agents at rest. |
| `overlap` | `OverlapResolver \| null` | `new OverlapResolver()` | `null` turns it off. |
| `congestion` | `CongestionModel \| null` | off | e.g. `new DensityCostModel()`. |
| `neighborRadius` | `number` | 4 | Neighbor search distance. |
| `maxNeighbors` | `number` | 10 | Nearest neighbors per agent. |
| `hashCellSize` | `number` | 2 | Neighbor grid bucket size; grows to the largest body diameter. |
| `arrivalRadius` | `number` | 0.5 | Arrival distance to the target. |
| `arrivalChainGap` | `number` | 0.2 | Arrival next to an arrived agent of the same group and goal; 0 turns it off. |
| `stuckDistance` | `number` | 0.5 | Less progress than this … |
| `stuckTime` | `number` | 2 | … within this time counts as `STUCK`. |
| `math` | `'native' \| 'strict'` | `'native'` | `'strict'` is bit-identical across engines. |

`CrowdTuning` picks `neighborRadius`, `maxNeighbors`, `arrivalRadius`, `arrivalChainGap`, `stuckDistance` and `stuckTime`, the options `configure()` changes.

`crowdPresets.socialForce()` and `crowdPresets.orca()` return `Partial<CrowdOptions>` with fresh instances: `{ timestep, ...crowdPresets.orca(), neighborRadius: 7 }`.

### Agents: `AgentId`, `AgentParams`, `AgentState`

```typescript
type AgentId = number;

interface AgentParams {
  readonly position: Readonly<Vec2>;
  readonly radius: number;
  readonly maxSpeed: number;
  readonly maxAccel?: number;          // unbounded when omitted
  readonly group?: number;             // one group with the same goal shares one route
  readonly velocity?: Readonly<Vec2>;
  readonly goal?: TileDelta;           // IDLE without one
  readonly target?: Readonly<Vec2>;    // as in setGoal()
  readonly arrived?: boolean;          // start ARRIVED at goal
}
```

| `AgentState` | Meaning |
| ------------ | ------- |
| `IDLE` | No goal. |
| `MOVING` | On its way. |
| `ARRIVED` | Within the arrival radius of its target. |
| `UNREACHABLE` | The guidance has no route. |
| `STUCK` | Has a route but makes too little progress; keeps trying. |
| `YIELDING` | At rest, but stepping aside or returning home. |

### Context: `CrowdContext` and views

Extension points read a `CrowdContext` with `tick`, `dt`, `agents`, `neighbors`, `navigation`, `density` and `math`.

| Interface | Members |
| --------- | ------- |
| `AgentView` | `count`, `indexOf(id)`, `id(i)`, `x/y/vx/vy(i)`, `radius(i)`, `maxSpeed(i)`, `maxAccel(i)`, `group(i)`, `state(i)`, `hasGoal(i)`, `goalNe/goalSe(i)`, `targetX/targetY(i)`, `targetPending(i)`, `homeX/homeY(i)`. Indices are valid within one tick. |
| `NeighborList` | `count`, `index: Int32Array`, `distSq: Float64Array`; nearest first, buffers reused per agent. |
| `NeighborQuery` | `within(x, y, radius, out: number[]): number[]`, indices ascending. |
| `NavigationView` | `width`, `height`, `sectorSize`, `isBlocked(ne, se)`, `cost(ne, se)`, `sectorAt(ne, se)`. |
| `DensityFieldView` | `width`, `height`, `at(ne, se)` in agents per cell. |
| `CrowdMath` | `exp`, `cos`, `sin`. |

### Extension points

```typescript
interface CrowdLifecycle {
  readonly kind?: string;  // identifies the component in snapshots
  prepare?(ctx: CrowdContext): void;
  release?(agent: AgentId): void;
  dispose?(): void;
  saveState?(writer: SnapshotWriter): void;
  loadState?(reader: SnapshotReader): void;
}

interface GuidanceProvider {
  readonly kind?: string;  // identifies the component in snapshots
  prepare(ctx: CrowdContext): void;
  preferredVelocity(ctx: CrowdContext, i: number, out: Vec2): GuidanceStatus; // 'OK' | 'UNREACHABLE'
  invalidate(sectors: ReadonlySet<SectorId>, level: Invalidation): void;      // 'STALE' | 'UNSAFE'
  release(agent: AgentId): void;
  dispose(): void;
  saveState?(writer: SnapshotWriter): void;
  loadState?(reader: SnapshotReader): void;
}

interface PreferredVelocityModifier extends CrowdLifecycle {
  apply(ctx: CrowdContext, agent: number, neighbors: NeighborList, preferred: Vec2): void;
}

interface VelocitySolver extends CrowdLifecycle {
  solve(ctx: CrowdContext, agent: number, neighbors: NeighborList, preferred: Readonly<Vec2>, out: Vec2): void;
}

interface SteeringForce extends CrowdLifecycle {
  accumulate(ctx: CrowdContext, agent: number, neighbors: NeighborList, outAccel: Vec2): void; // add, never overwrite
}

interface TargetAssigner extends CrowdLifecycle {
  assign(ctx: CrowdContext, request: TargetRequest): void;
}

interface TargetRequest {
  readonly group: number;
  readonly goalNe: number;
  readonly goalSe: number;
  readonly agents: readonly number[];  // ascending id
  readonly targetX: Float64Array;      // out, parallel to agents
  readonly targetY: Float64Array;
}

type ArrivalAction = 'hold' | 'yield' | 'settle';

interface ArrivalBehavior extends CrowdLifecycle {
  preferredVelocity(ctx: CrowdContext, agent: number, neighbors: NeighborList, out: Vec2): ArrivalAction;
}

interface CongestionModel {
  readonly kind?: string;  // identifies the component in snapshots
  attach(grid: Grid, navigation: NavigationView, dt: number): void;
  observe(ctx: CrowdContext): void;
  commit(ctx: CrowdContext): CongestionCommit; // { stale, unsafe: ReadonlySet<SectorId> }
  readonly field: DensityFieldView | undefined;
  applyTerrain?(changes: readonly CostChange[]): ReadonlySet<SectorId>;
  dispose(): void;
  saveState?(writer: SnapshotWriter): void;
  loadState?(reader: SnapshotReader): void;
}

interface CostChange { readonly ne: number; readonly se: number; readonly cost: number }
```

### Built-in strategies

Every built-in strategy takes its options in the constructor, changes them live with `configure(options)` (omitted ones keep their value, invalid ones throw) and returns them with the `options` getter. Defaults are in [CROWD.md](CROWD.md#defaults).

| Class | Implements | Constructor | Options | Extra members |
| ----- | ---------- | ----------- | ------- | ------------- |
| `FlowRouteGuidance` | `GuidanceProvider` | `(pathfinder, gridId, options?)` | `maxPlansPerTick`, `lookahead`, `slowRadius`, `retryInterval`, `routeTtl` | `getRoute(agent): FlowRoute \| null`, `getRouteCount()`, `getPlanCount()` |
| `PathGuidance` | `GuidanceProvider` | `(pathfinder, gridId, options?)` | `maxPlansPerTick`, `replanInterval`, `waypointRadius`, `slowRadius`, `retryInterval` | `getPath(agent): readonly Waypoint[] \| null`, `getPlanCount()` |
| `SocialForceSolver` | `VelocitySolver` | `(options? & { forces? })` | `relaxationTime` | `forces` default `[new PowerLawAvoidance(), new Separation()]` |
| `OrcaSolver` | `VelocitySolver` | `(options?)` | `timeHorizon`, `obstacleTimeHorizon` | |
| `SideRule` | `PreferredVelocityModifier` | `(options?)` | `side`, `strength`, `angle`, `horizon`, `inflate`, `lateral`, `overtake`, `overtakeBelow` | |
| `PowerLawAvoidance` | `SteeringForce` | `(options?)` | `strength`, `tau0`, `horizon`, `tauMin`, `maxForce` | |
| `Separation` | `SteeringForce` | `(options?)` | `range`, `strength` | |
| `CellCenterTargets` | `TargetAssigner` | `()` | — | |
| `SlotTargets` | `TargetAssigner` | `(options?)` | `spacing`, `searchRadius` | |
| `HoldPosition` | `ArrivalBehavior` | `()` | — | |
| `StepAsideReturnHome` | `ArrivalBehavior` | `(options?)` | `horizon`, `inflate`, `lookRadius`, `sideStepSpeed`, `returnDelay`, `homeTolerance`, `giveUpTime` | |
| `OverlapResolver` | — | `(options?)` | `iterations`, `stiffness` | |
| `DensityCostModel` | `CongestionModel` | `(options?)` | `smoothingTime`, `freeDensity`, `costPerDensity`, `maxSurcharge`, `riseThreshold`, `fallThreshold`, `maxStep`, `commitInterval`, `dwellTime` | `surchargeAt(ne, se)`, `baseCostAt(ne, se)` |

The options types follow the class names: `FlowRouteGuidanceOptions`, `PathGuidanceOptions`, `SocialForceSolverOptions` (plus `SocialForceSolverParts`), `OrcaSolverOptions`, `SideRuleOptions`, `PowerLawOptions`, `SeparationOptions`, `SlotTargetsOptions`, `StepAsideReturnHomeOptions`, `OverlapResolverOptions`, `DensityCostOptions`.

### Crowd utilities

```typescript
// NavigationView over a grid, reading the live cost arrays.
class GridNavigation implements NavigationView {
  constructor(grid: Grid);
  sectorObjectAt(ne: number, se: number): Sector | undefined;
  allSectors(): readonly (Sector | undefined)[];
}

// Exponentially smoothed density in agents per cell.
class DensityField implements DensityFieldView {
  constructor(width: number, height: number, dt: number, smoothingTime: number);
  setSmoothing(dt: number, smoothingTime: number): void;
  splat(x: number, y: number, weight?: number): void;
  update(): void;
  activeCells(): { readonly cells: Int32Array; readonly count: number };
  total(): number;
  clear(): void;
}

// Walls: move a circle in sub-steps with sliding, push it out of blocked cells, move a point into the nearest free cell,
// test whether a circle moving straight keeps its radius of clearance from the blocked cells it passes.
moveWithWalls(nav: NavigationView, pos: Vec2, vel: Vec2 | null, radius: number, dx: number, dy: number): void;
resolveWalls(nav: NavigationView, pos: Vec2, vel: Vec2 | null, radius: number): boolean;
pushOut(nav: NavigationView, pos: Vec2): boolean;
isSweepClear(nav: NavigationView, fromX: number, fromY: number, toX: number, toY: number, radius: number): boolean;

// Time until two discs touch; Infinity when never, 0 when overlapping.
timeToCollision(x: number, y: number, vx: number, vy: number, r: number): number;

// Math: engine functions or bit-identical ones.
nativeMath: CrowdMath; strictMath: CrowdMath;
strictExp(x: number): number; strictSin(x: number): number; strictCos(x: number): number;

// Snapshots: binary state for custom components.
SNAPSHOT_FORMAT_VERSION: number;
class SnapshotWriter { number(v); boolean(v); string(v); numbers(v: ArrayLike<number>); byteArray(v: Uint8Array); finish(): Uint8Array }
class SnapshotReader { constructor(snapshot: Uint8Array); number(); boolean(); string(); numbers(): Float64Array; byteArray(): Uint8Array; expect(what, actual, expected); assertEnd() }
class SnapshotError extends Error {}
```

`Vec2` is `{ x, y }` with `x` along `ne` and `y` along `se`. The helpers write into `out` and return it, so `out` may be an input: `vec2`, `set`, `copy`, `add`, `sub`, `scale`, `addScaled`, `normalize`, `clampLength`, `perpRight`. `dot`, `cross`, `length`, `lengthSq` and `distanceSq` return numbers; `VEC2_EPSILON_SQ` is the zero threshold of `normalize()`.
