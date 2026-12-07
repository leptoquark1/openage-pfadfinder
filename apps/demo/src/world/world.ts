import {
  buildGrid,
  COST_IMPASSABLE,
  COST_MAX,
  COST_MIN,
  FLOW_PATHABLE_MASK,
  type FlowField,
  type FlowRoute,
  type Grid,
  Pathfinder,
  type Sector,
  type SectorId,
  type Waypoint,
} from '@leptoquark1/openage-pfadfinder';
import {
  type AgentId,
  type CrowdSimulation,
  FlowRouteGuidance,
  type PathGuidance,
  type Vec2,
} from '@leptoquark1/openage-pfadfinder-crowd';
import {
  applyCrowdSettings,
  CROWD_TIMESTEP,
  type Crowd,
  type CrowdSettings,
  type CrowdSettingsPatch,
  createCrowd,
  DEFAULT_CROWD_SETTINGS,
  MAX_CROWD_STEPS,
  needsNewCrowd,
  patchCrowdSettings,
  type ObstacleView,
} from './crowd.js';
import { DeterminismCheck, type DeterminismReport } from './determinism-check.js';
import { BRUSH_STEP, generateHills, isCliff, sculpt, slopeSurcharge, steepness } from './elevation.js';
import { PerfMeter } from './perf.js';
import { mapCell, mapChar, type SharedLayout, type SharedSandbox, type SharedScene, sharedSandbox } from './share.js';
import { type TerrainId, terrainById } from './terrain.js';

/** Edge length of one grid cell in CSS pixels. */
export const CELL_SIZE = 32;

/** Cells per sector edge — the subdivision the portal graph is built on. */
export const SECTOR_SIZE = 8;

/** A unit steered by the flow fields towards the target. */
export interface Mob {
  x: number;
  y: number;
  /** Spawn position — a mob returns here after reaching the target. */
  readonly spawnX: number;
  readonly spawnY: number;
  /** Individual travel speed on free ground in px/s, drawn at spawn time. Terrain slows it down. */
  readonly speed: number;
  /** Cells the mob will pass through, traced along its route. */
  trace: Waypoint[];
  /** World version the trace was built against; -1 forces a refresh. */
  traceVersion: number;
  route: FlowRoute | null;
  /** True when the library has no route to the target for this mob. */
  blocked: boolean;
  agent: AgentId;
  readonly group: number;
}

/** Endpoints of a patrol route, in canvas pixels. */
export interface PatrolRoute {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/** A free-floating obstacle that bounces around and re-stamps the cost field. */
export interface MovingObstacle {
  x: number;
  y: number;
  angle: number;
  readonly speed: number;
  readonly size: number;
  /** Route the obstacle pendles between; null for free-floating ones. */
  readonly patrol: PatrolRoute | null;
  /** True while the obstacle heads for endpoint B, false back towards A. */
  headingToB: boolean;
}

export interface WorldStats {
  readonly mobs: number;
  readonly obstacles: number;
  readonly blocked: number;
  readonly hasTarget: boolean;
}

/** Mob traces refreshed per planning tick, so a large crowd spreads over ticks. */
const TRACES_PER_TICK = 12;

const DETERMINISM_CHECK_TICKS = 600;

export const MOB_SPEED_MIN = 70; // px/s
export const MOB_SPEED_MAX = 160; // px/s
export const MOB_RADIUS = 6;
const OBSTACLE_SPEED = 42; // px/s
export const OBSTACLE_SIZE = 26;
const REPULSION_STRENGTH = 260;
const ARRIVAL_DISTANCE = MOB_RADIUS + 4;

/** Radius in cells around the target that `scatterWallsAroundTarget` rewrites. */
export const SCATTER_RADIUS = 12;
/** Share of the scatter area's cells that end up as wall. */
const SCATTER_WALL_DENSITY = 0.22;
/** Cell-count range of one scattered wall segment. */
const SCATTER_SEGMENT_MIN = 2;
const SCATTER_SEGMENT_MAX = 5;

/** Chance a carved maze passage grows a second lane (two-cell-wide corridor). */
const MAZE_WIDEN_CHANCE = 0.25;
/** Chance a maze dead end is opened into a neighbouring corridor (braiding). */
const MAZE_BRAID_CHANCE = 0.5;
/** Share of maze lattice cells that becomes open rooms. */
const MAZE_ROOM_DENSITY = 0.03;
/** Lattice cells per room edge — a room spans `2 * extent - 1` cells. */
const MAZE_ROOM_MIN = 2;
const MAZE_ROOM_MAX = 3;

export class World {
  private sectorsX = 0;
  private sectorsY = 0;
  private cols = 0;
  private rows = 0;
  protected viewCols = 0;
  protected viewRows = 0;

  /** Painted walls — the persistent part of the cost layer. */
  private staticCost = new Uint8Array(0);
  /** Impassable cells in `staticCost`, kept in step with every write to it. */
  private wallCount = 0;
  /**
   * Wall layer right after the active labyrinth was generated, so
   * `removeLabyrinth()` can tell its walls from later edits. null while no
   * labyrinth is active.
   */
  private labyrinth: Uint8Array | null = null;
  /**
   * Painted terrain: the cost of each cell while no wall stands on it,
   * `COST_MIN` for free ground. Kept apart from the walls, so a wall painted
   * on terrain, a labyrinth or a scatter leaves the terrain underneath.
   */
  private terrain = new Uint8Array(0);
  private heights = new Float32Array(0);
  private heightsVersion = 0;
  /** Static walls plus moving obstacles, the layer sectors are built from. */
  private dynamicCost = new Uint8Array(0);

  private grid: Grid | null = null;
  private readonly pathfinder = new Pathfinder();

  protected target: Waypoint | null = null;
  protected readonly mobs: Mob[] = [];
  protected timeScale = 1;
  protected paused = false;
  private readonly obstacles: MovingObstacle[] = [];

  /** First endpoint of the patrol route being placed — pending until the second click. */
  private patrolAnchor: { x: number; y: number } | null = null;
  private pendingSandbox: SharedSandbox | null = null;

  /** Bumped whenever anything invalidates the routes. */
  private version = 0;
  private costDirty = true;
  private lastPlanMs = 0;
  private traceCursor = 0;
  /** Dirty cells in dynamic-layer coordinates, accumulated since the last planning tick. */
  private dirtyMinNe = 0;
  private dirtyMaxNe = -1;
  private dirtyMinSe = 0;
  private dirtyMaxSe = -1;
  /** True when the next planning tick must rebuild the whole grid, not just dirty sectors. */
  private gridDirtyAll = true;

  private crowd: CrowdSimulation | null = null;
  private determinismCheck: DeterminismCheck | null = null;
  private lastDeterminismReport: DeterminismReport | null = null;
  private guidance: FlowRouteGuidance | PathGuidance | null = null;
  private crowdParts: Crowd | null = null;
  private crowdSettings: CrowdSettings = DEFAULT_CROWD_SETTINGS;
  private crowdHandling = true;
  private readonly directRoutes = new Map<number, FlowRoute | null>();
  private planVersion = -1;
  private crowdAccumulator = 0;
  private readonly agentPosition: Vec2 = { x: 0, y: 0 };
  private obstacleViews: ObstacleView[] = [];
  /** Merged flow cells of the routes in use, rebuilt on demand for the overlay. */
  private readonly flowOverlay: Map<SectorId, Uint8Array> = new Map();
  private flowOverlayStale = true;

  /** Pulse phase for the target ring, advanced by `step()`. */
  private elapsedMs = 0;

  /** Phase timings behind the performance panel. */
  private readonly perf = new PerfMeter();

  getGrid(): Grid | null {
    return this.grid;
  }

  getCols(): number {
    return this.cols;
  }

  getRows(): number {
    return this.rows;
  }

  getTarget(): Waypoint | null {
    return this.target;
  }

  getMobs(): readonly Mob[] {
    return this.mobs;
  }

  getObstacles(): readonly MovingObstacle[] {
    return this.obstacles;
  }

  getStaticCost(): Uint8Array {
    return this.staticCost;
  }

  /** Terrain layer: the cost of every cell without its wall, `COST_MIN` for free ground. */
  getTerrain(): Uint8Array {
    return this.terrain;
  }

  getHeights(): Float32Array {
    return this.heights;
  }

  getHeightsVersion(): number {
    return this.heightsVersion;
  }

  hasHeights(): boolean {
    return this.heights.some(height => height > 0);
  }

  isCliffCell(ne: number, se: number): boolean {
    return isCliff(steepness(this.heights, this.cols, this.rows, ne, se));
  }

  /**
   * Flow cells of the routes the mobs currently follow, per sector. Where
   * several routes cover a cell, the first one wins.
   */
  getFlowOverlay(): ReadonlyMap<SectorId, Uint8Array> {
    if (this.flowOverlayStale) {
      this.flowOverlayStale = false;
      this.flowOverlay.clear();
      const fields = new Set<FlowField>();
      for (const route of this.activeRoutes()) {
        for (const { sector, flowField } of route.getSteps()) {
          if (fields.has(flowField)) {
            continue;
          }
          fields.add(flowField);
          let cells = this.flowOverlay.get(sector.getId());
          if (!cells) {
            cells = new Uint8Array(SECTOR_SIZE * SECTOR_SIZE);
            this.flowOverlay.set(sector.getId(), cells);
          }
          const source = flowField.getCells();
          for (let i = 0; i < cells.length; i++) {
            if ((cells[i]! & FLOW_PATHABLE_MASK) === 0) {
              cells[i] = source[i]!;
            }
          }
        }
      }
    }
    return this.flowOverlay;
  }

  /** The distinct routes the mobs currently follow. */
  getActiveRoutes(): readonly FlowRoute[] {
    return [...this.activeRoutes()];
  }

  private activeRoutes(): Set<FlowRoute> {
    const routes = new Set<FlowRoute>();
    for (const mob of this.mobs) {
      if (mob.route) {
        routes.add(mob.route);
      }
    }
    return routes;
  }

  getElapsedMs(): number {
    return this.elapsedMs;
  }

  /** Timing collector — the render loop feeds it too, the panel reads it. */
  getPerf(): PerfMeter {
    return this.perf;
  }

  getCrowdParts(): Crowd | null {
    return this.crowdParts;
  }

  getCrowdSettings(): CrowdSettings {
    return this.crowdSettings;
  }

  hasCrowdHandling(): boolean {
    return this.crowdHandling;
  }

  setCrowdHandling(enabled: boolean): void {
    if (enabled === this.crowdHandling) {
      return;
    }
    this.crowdHandling = enabled;
    if (this.grid) {
      this.rebuildCrowd();
    }
  }

  setCrowdSettings(patch: CrowdSettingsPatch): void {
    const prev = this.crowdSettings;
    const next = patchCrowdSettings(prev, patch);
    this.crowdSettings = next;
    if (!this.grid || !this.crowdParts) {
      return;
    }
    if (needsNewCrowd(prev, next)) {
      this.rebuildCrowd();
    } else {
      applyCrowdSettings(this.crowdParts, next);
      if (this.determinismCheck) {
        applyCrowdSettings(this.determinismCheck.shadow, next);
      }
    }
  }

  startDeterminismCheck(ticks = DETERMINISM_CHECK_TICKS): boolean {
    if (!this.grid || !this.crowdParts) {
      return false;
    }
    this.stopDeterminismCheck();
    const pathfinder = new Pathfinder();
    const grid = buildGrid(this.dynamicCost.slice(), { width: this.cols, height: this.rows }, SECTOR_SIZE);
    pathfinder.addGrid(grid);
    const snapshot = this.crowdParts.simulation.snapshot();
    const shadow = createCrowd(pathfinder, grid.getId(), this.crowdSettings, () => this.obstacleViews, snapshot);
    this.determinismCheck = new DeterminismCheck(this.crowdParts.simulation, shadow, ticks);
    this.crowd = this.determinismCheck.crowd;
    return true;
  }

  getDeterminismReport(): DeterminismReport | null {
    return this.determinismCheck?.report() ?? this.lastDeterminismReport;
  }

  private stopDeterminismCheck(): void {
    if (!this.determinismCheck) {
      return;
    }
    this.determinismCheck.stop();
    this.lastDeterminismReport = this.determinismCheck.report();
    this.determinismCheck = null;
    this.crowd = this.crowdParts?.simulation ?? null;
  }

  getStats(): WorldStats {
    let blocked = 0;
    for (const mob of this.mobs) {
      if (mob.blocked) {
        blocked++;
      }
    }
    return {
      mobs: this.mobs.length,
      obstacles: this.wallCount + this.obstacles.length,
      blocked,
      hasTarget: this.target !== null,
    };
  }

  /**
   * Fit the world to a viewport measured in cells. The grid is rounded up to
   * whole sectors; cells past the viewport stay impassable.
   */
  resize(viewCols: number, viewRows: number): void {
    if (viewCols === this.viewCols && viewRows === this.viewRows) {
      return;
    }
    this.viewCols = viewCols;
    this.viewRows = viewRows;
    const sectorsX = Math.max(1, Math.ceil(viewCols / SECTOR_SIZE));
    const sectorsY = Math.max(1, Math.ceil(viewRows / SECTOR_SIZE));
    if (sectorsX !== this.sectorsX || sectorsY !== this.sectorsY) {
      this.resizeLayers(sectorsX, sectorsY);
    }

    // Mobs and obstacles keep pixel positions when the view shrinks —
    // pull anything now outside it back inside, so a mob never freezes
    // forever on an impassable cell.
    const worldW = viewCols * CELL_SIZE;
    const worldH = viewRows * CELL_SIZE;
    for (const mob of this.mobs) {
      mob.x = Math.min(Math.max(mob.x, CELL_SIZE / 2), worldW - CELL_SIZE / 2);
      mob.y = Math.min(Math.max(mob.y, CELL_SIZE / 2), worldH - CELL_SIZE / 2);
    }
    for (const o of this.obstacles) {
      const margin = o.size / 2 + 2;
      o.x = Math.min(Math.max(o.x, margin), worldW - margin);
      o.y = Math.min(Math.max(o.y, margin), worldH - margin);
      if (o.patrol) {
        o.patrol.ax = Math.min(Math.max(o.patrol.ax, margin), worldW - margin);
        o.patrol.ay = Math.min(Math.max(o.patrol.ay, margin), worldH - margin);
        o.patrol.bx = Math.min(Math.max(o.patrol.bx, margin), worldW - margin);
        o.patrol.by = Math.min(Math.max(o.patrol.by, margin), worldH - margin);
      }
    }

    // The target is a cell, not a pixel position: pull it back inside as
    // well, onto the nearest free cell if the clamped one is a wall. Left
    // outside, it would sit on an impassable cell and every mob would turn
    // blocked.
    if (this.target && (this.target.ne >= viewCols || this.target.se >= viewRows)) {
      const clamped = { ne: Math.min(this.target.ne, viewCols - 1), se: Math.min(this.target.se, viewRows - 1) };
      this.target = this.nearestFreeCell(clamped);
    }

    // The passable area changed, so the grid needs a full rebuild.
    this.gridDirtyAll = true;
    this.markCellsDirty(0, 0, this.cols - 1, this.rows - 1);

    if (this.pendingSandbox) {
      const shared = this.pendingSandbox;
      this.pendingSandbox = null;
      this.importScene(shared);
    }
  }

  private resizeLayers(sectorsX: number, sectorsY: number): void {
    const cols = sectorsX * SECTOR_SIZE;
    const rows = sectorsY * SECTOR_SIZE;

    // Carry painted walls over into the resized layer, and the labyrinth's
    // snapshot with them so it can still be removed. New cells are free in
    // both, so removal leaves them alone.
    const freeLayer = () => new Uint8Array(cols * rows).fill(COST_MIN);
    const next = resizeLayer(this.staticCost, this.cols, this.rows, freeLayer(), cols);
    const terrain = resizeLayer(this.terrain, this.cols, this.rows, freeLayer(), cols);
    if (this.labyrinth) {
      this.labyrinth = resizeLayer(this.labyrinth, this.cols, this.rows, freeLayer(), cols);
    }
    this.heights = resizeLayer(this.heights, this.cols, this.rows, new Float32Array(cols * rows), cols);
    this.heightsVersion++;

    this.sectorsX = sectorsX;
    this.sectorsY = sectorsY;
    this.cols = cols;
    this.rows = rows;
    this.staticCost = next;
    this.terrain = terrain;
    this.dynamicCost = new Uint8Array(cols * rows);
    this.recountWalls();
  }

  reset(): void {
    this.staticCost.fill(COST_MIN);
    this.terrain.fill(COST_MIN);
    this.heights.fill(0);
    this.heightsVersion++;
    this.wallCount = 0;
    this.labyrinth = null;
    this.mobs.length = 0;
    this.obstacles.length = 0;
    this.patrolAnchor = null;
    this.target = null;
    this.disposeCrowd();
    this.gridDirtyAll = true;
    this.markCellsDirty(0, 0, this.cols - 1, this.rows - 1);
  }

  /**
   * Overwrite the wall layer with a randomly generated labyrinth: a
   * randomized depth-first backtracker over the odd-cell lattice, then
   * loosened up — some passages widen to two lanes, dead ends braid into
   * loops, and a few small open rooms are carved. Corridor widths vary
   * between one and two cells, walls between one and a few cells.
   *
   * The loosening passes only ever carve, never stamp, so the walkable
   * cells stay fully connected: everything the DFS reached stays
   * reachable, and every carve joins onto it.
   *
   * Every existing obstacle — painted walls, moving and patrolling
   * obstacles, a half-placed patrol route — is removed first; the UI asks
   * for confirmation before calling this. The target and mobs stay: the
   * target cell, every cell a mob's body overlaps and every mob's spawn
   * cell are kept free together with their four neighbours, and each gets
   * a passage to the nearest lattice cell, so nothing is buried and every
   * one of them can reach every other.
   */
  generateLabyrinth(): void {
    if (this.cols === 0 || this.rows === 0) {
      return;
    }

    const mazeW = Math.floor((this.viewCols - 1) / 2);
    const mazeH = Math.floor((this.viewRows - 1) / 2);
    if (mazeW < 1 || mazeH < 1) {
      return;
    }

    const inWorld = (ne: number, se: number) => ne >= 0 && se >= 0 && ne < this.viewCols && se < this.viewRows;
    const carve = (ne: number, se: number) => {
      this.staticCost[ne + se * this.cols] = COST_MIN;
    };

    // The labyrinth replaces every obstacle; painted walls go with the
    // fill below.
    this.obstacles.length = 0;
    this.patrolAnchor = null;

    // Everything is wall first; the walk carves corridors and the
    // passages between them.
    this.staticCost.fill(COST_IMPASSABLE);

    const carveLattice = (idx: number) => {
      const ne = ((idx % mazeW) * 2 + 1) | 0;
      const se = (Math.floor(idx / mazeW) * 2 + 1) | 0;
      this.staticCost[ne + se * this.cols] = COST_MIN;
    };

    const visited = new Uint8Array(mazeW * mazeH);
    const start = Math.floor(Math.random() * mazeW * mazeH);
    visited[start] = 1;
    carveLattice(start);

    const stack: number[] = [start];
    while (stack.length > 0) {
      const current = stack[stack.length - 1]!;
      const ci = current % mazeW;
      const cj = Math.floor(current / mazeW);

      const candidates: number[] = [];
      if (ci > 0 && !visited[current - 1]) {
        candidates.push(current - 1);
      }
      if (ci < mazeW - 1 && !visited[current + 1]) {
        candidates.push(current + 1);
      }
      if (cj > 0 && !visited[current - mazeW]) {
        candidates.push(current - mazeW);
      }
      if (cj < mazeH - 1 && !visited[current + mazeW]) {
        candidates.push(current + mazeW);
      }

      if (candidates.length === 0) {
        stack.pop();
        continue;
      }

      const next = candidates[Math.floor(Math.random() * candidates.length)]!;
      visited[next] = 1;
      carveLattice(next);

      // The passage is the even cell between both lattice cells…
      const passageNe = ci + (next % mazeW) + 1;
      const passageSe = cj + Math.floor(next / mazeW) + 1;
      carve(passageNe, passageSe);

      // …and sometimes grows a second lane alongside, doubling the
      // corridor for its whole lattice step.
      if (Math.random() < MAZE_WIDEN_CHANCE) {
        const horizontal = passageSe % 2 === 1;
        const offNe = horizontal ? 0 : 1;
        const offSe = horizontal ? 1 : 0;
        for (const [dn, ds] of [
          [-offNe, -offSe],
          [offNe, offSe],
        ] as const) {
          const wNe = passageNe + dn;
          const wSe = passageSe + ds;
          if (inWorld(wNe, wSe)) {
            carve(wNe, wSe);
          }
        }
      }

      stack.push(next);
    }

    // A few open rooms on the lattice, so the maze has places to breathe.
    const rooms = Math.floor(mazeW * mazeH * MAZE_ROOM_DENSITY);
    for (let r = 0; r < rooms; r++) {
      const extent = MAZE_ROOM_MIN + Math.floor(Math.random() * (MAZE_ROOM_MAX - MAZE_ROOM_MIN + 1));
      const li = Math.floor(Math.random() * (mazeW - extent + 1));
      const lj = Math.floor(Math.random() * (mazeH - extent + 1));
      // The room spans `2 * extent - 1` cells with the lattice cell
      // `li, lj` as its odd/odd corner.
      for (let se = 2 * lj; se <= 2 * (lj + extent - 1); se++) {
        for (let ne = 2 * li; ne <= 2 * (li + extent - 1); ne++) {
          if (inWorld(ne, se)) {
            carve(ne, se);
          }
        }
      }
    }

    // Braiding: a dead-end lattice cell opens one wall towards a free
    // neighbour, turning dangling corridors into loops.
    for (let idx = 0; idx < mazeW * mazeH; idx++) {
      const ci = idx % mazeW;
      const cj = Math.floor(idx / mazeW);
      const ne = ci * 2 + 1;
      const se = cj * 2 + 1;

      let free = 0;
      if (inWorld(ne - 1, se) && this.staticCost[ne - 1 + se * this.cols] === COST_MIN) {
        free++;
      }
      if (inWorld(ne + 1, se) && this.staticCost[ne + 1 + se * this.cols] === COST_MIN) {
        free++;
      }
      if (inWorld(ne, se - 1) && this.staticCost[ne + (se - 1) * this.cols] === COST_MIN) {
        free++;
      }
      if (inWorld(ne, se + 1) && this.staticCost[ne + (se + 1) * this.cols] === COST_MIN) {
        free++;
      }
      if (free > 1 || Math.random() >= MAZE_BRAID_CHANCE) {
        continue;
      }

      const options: Array<[number, number]> = [];
      for (const [dn, ds] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const wNe = ne + dn * 2;
        const wSe = se + ds * 2;
        // The wall's far side must be a lattice cell — walls widened
        // to two lanes or room rims never braid, their far side is
        // already free.
        if (!inWorld(wNe, wSe) || wNe % 2 !== 1 || wSe % 2 !== 1) {
          continue;
        }
        if (this.staticCost[wNe + wSe * this.cols] === COST_MIN) {
          options.push([dn, ds]);
        }
      }
      if (options.length > 0) {
        const [dn, ds] = options[Math.floor(Math.random() * options.length)]!;
        carve(ne + dn, se + ds);
      }
    }

    // Objects keep their footing: their cells and direct neighbours stay
    // free, and each such pocket gets an L-shaped, 4-connected passage to
    // the nearest lattice cell. Every lattice cell is on the DFS tree, so
    // that connects the pocket to every other one — also near the right and
    // bottom edges, where the lattice stops short of the last column or row.
    const keepClear = (ne: number, se: number) => {
      if (!inWorld(ne, se)) {
        return;
      }
      this.staticCost[ne + se * this.cols] = COST_MIN;
    };
    const nearestLattice = (v: number, size: number) => Math.min(Math.max(v % 2 === 1 ? v : v - 1, 1), size * 2 - 1);
    const anchor = (ne: number, se: number) => {
      if (!inWorld(ne, se)) {
        return;
      }
      keepClear(ne, se);
      keepClear(ne - 1, se);
      keepClear(ne + 1, se);
      keepClear(ne, se - 1);
      keepClear(ne, se + 1);
      const toNe = nearestLattice(ne, mazeW);
      const toSe = nearestLattice(se, mazeH);
      for (let n = Math.min(ne, toNe); n <= Math.max(ne, toNe); n++) {
        keepClear(n, se);
      }
      for (let s = Math.min(se, toSe); s <= Math.max(se, toSe); s++) {
        keepClear(toNe, s);
      }
    };

    if (this.target) {
      anchor(this.target.ne, this.target.se);
    }
    for (const mob of this.mobs) {
      // Every cell the mob's body overlaps, not just its centre — a mob
      // standing near a cell edge must not end up half inside a wall.
      const neStart = Math.floor((mob.x - MOB_RADIUS) / CELL_SIZE);
      const neEnd = Math.floor((mob.x + MOB_RADIUS) / CELL_SIZE);
      const seStart = Math.floor((mob.y - MOB_RADIUS) / CELL_SIZE);
      const seEnd = Math.floor((mob.y + MOB_RADIUS) / CELL_SIZE);
      for (let se = seStart; se <= seEnd; se++) {
        for (let ne = neStart; ne <= neEnd; ne++) {
          anchor(ne, se);
        }
      }
      // The spawn point too: a mob returns there after reaching the target.
      const spawn = this.cellAt(mob.spawnX, mob.spawnY);
      if (spawn) {
        anchor(spawn.ne, spawn.se);
      }
    }

    this.labyrinth = this.staticCost.slice();
    this.recountWalls();
    this.markCellsDirty(0, 0, this.cols - 1, this.rows - 1);
  }

  /** True while a generated labyrinth is active and can be removed. */
  hasLabyrinth(): boolean {
    return this.labyrinth !== null;
  }

  /**
   * Undo the active labyrinth: every cell it walled that is still a wall
   * turns free. Walls painted or scattered since onto cells the labyrinth
   * left free stay. The obstacles removed by `generateLabyrinth()` do not
   * come back.
   */
  removeLabyrinth(): void {
    const labyrinth = this.labyrinth;
    if (!labyrinth) {
      return;
    }
    this.labyrinth = null;

    for (let idx = 0; idx < this.staticCost.length; idx++) {
      if (labyrinth[idx] === COST_IMPASSABLE && this.staticCost[idx] === COST_IMPASSABLE) {
        this.staticCost[idx] = COST_MIN;
      }
    }

    this.recountWalls();
    this.markCellsDirty(0, 0, this.cols - 1, this.rows - 1);
  }

  /**
   * Scatter random wall segments and corridors around the target: no
   * closed maze, just loose obstacles. Everything within `SCATTER_RADIUS`
   * cells of the target is rewritten — walls cleared first, then short
   * straight segments stamped until roughly `SCATTER_WALL_DENSITY` of the
   * area is wall.
   *
   * The target, mobs and moving obstacles keep their cells plus the four
   * neighbours free (no object buried, every pocket open), and a straight
   * corridor is carved from the target to every mob inside the area — so a
   * route to the target always exists, whatever the dice rolled.
   *
   * Returns false when there is no target yet or the world is empty.
   */
  scatterWallsAroundTarget(): boolean {
    const target = this.target;
    if (!target || this.cols === 0 || this.rows === 0) {
      return false;
    }

    const minNe = Math.max(0, target.ne - SCATTER_RADIUS);
    const maxNe = Math.min(this.viewCols - 1, target.ne + SCATTER_RADIUS);
    const minSe = Math.max(0, target.se - SCATTER_RADIUS);
    const maxSe = Math.min(this.viewRows - 1, target.se + SCATTER_RADIUS);

    // Start from a clean slate inside the scatter area.
    for (let se = minSe; se <= maxSe; se++) {
      for (let ne = minNe; ne <= maxNe; ne++) {
        this.staticCost[ne + se * this.cols] = COST_MIN;
      }
    }

    const protectedSet = new Set<number>();
    const keepFree = (ne: number, se: number) => {
      if (ne < 0 || se < 0 || ne >= this.viewCols || se >= this.viewRows) {
        return;
      }
      protectedSet.add(ne + se * this.cols);
    };
    const protectAround = (ne: number, se: number) => {
      keepFree(ne, se);
      keepFree(ne - 1, se);
      keepFree(ne + 1, se);
      keepFree(ne, se - 1);
      keepFree(ne, se + 1);
    };

    protectAround(target.ne, target.se);
    for (const mob of this.mobs) {
      const cell = this.cellAt(mob.x, mob.y);
      if (cell) {
        protectAround(cell.ne, cell.se);
      }
    }
    for (const o of this.obstacles) {
      const half = o.size / 2;
      const neStart = Math.max(0, Math.floor((o.x - half) / CELL_SIZE));
      const neEnd = Math.min(this.cols - 1, Math.floor((o.x + half) / CELL_SIZE));
      const seStart = Math.max(0, Math.floor((o.y - half) / CELL_SIZE));
      const seEnd = Math.min(this.rows - 1, Math.floor((o.y + half) / CELL_SIZE));
      for (let se = seStart; se <= seEnd; se++) {
        for (let ne = neStart; ne <= neEnd; ne++) {
          protectAround(ne, se);
        }
      }
    }

    const area = (maxNe - minNe + 1) * (maxSe - minSe + 1);
    const wallBudget = Math.floor(area * SCATTER_WALL_DENSITY);

    // Stamp random straight segments until the density target is met.
    let stamped = 0;
    let guard = 0;
    while (stamped < wallBudget && guard < wallBudget * 20) {
      guard++;
      const horizontal = Math.random() < 0.5;
      const len = SCATTER_SEGMENT_MIN + Math.floor(Math.random() * (SCATTER_SEGMENT_MAX - SCATTER_SEGMENT_MIN + 1));
      const ne = minNe + Math.floor(Math.random() * (maxNe - minNe + 1));
      const se = minSe + Math.floor(Math.random() * (maxSe - minSe + 1));

      for (let i = 0; i < len; i++) {
        const cNe = horizontal ? ne + i : ne;
        const cSe = horizontal ? se : se + i;
        if (cNe < minNe || cNe > maxNe || cSe < minSe || cSe > maxSe) {
          break;
        }
        const idx = cNe + cSe * this.cols;
        if (this.staticCost[idx] === COST_IMPASSABLE || protectedSet.has(idx)) {
          continue;
        }
        this.staticCost[idx] = COST_IMPASSABLE;
        stamped++;
      }
    }

    // Corridor from the target to every mob inside the area, so the flow
    // fields always find a route no matter how the segments landed.
    for (const mob of this.mobs) {
      const cell = this.cellAt(mob.x, mob.y);
      if (!cell) {
        continue;
      }
      if (Math.abs(cell.ne - target.ne) > SCATTER_RADIUS || Math.abs(cell.se - target.se) > SCATTER_RADIUS) {
        continue;
      }
      this.carveCorridor(target.ne, target.se, cell.ne, cell.se);
    }

    this.recountWalls();
    this.markCellsDirty(minNe, minSe, maxNe, maxSe);
    return true;
  }

  /** Clear the cells along the straight line between two points (Bresenham). */
  private carveCorridor(fromNe: number, fromSe: number, toNe: number, toSe: number): void {
    let ne = fromNe;
    let se = fromSe;
    const dNe = Math.abs(toNe - fromNe);
    const dSe = Math.abs(toSe - fromSe);
    const sNe = fromNe < toNe ? 1 : -1;
    const sSe = fromSe < toSe ? 1 : -1;
    let err = dNe - dSe;

    for (;;) {
      this.staticCost[ne + se * this.cols] = COST_MIN;
      if (ne === toNe && se === toSe) {
        break;
      }
      const e2 = 2 * err;
      if (e2 > -dSe) {
        err -= dSe;
        ne += sNe;
      }
      if (e2 < dNe) {
        err += dNe;
        se += sSe;
      }
    }
  }

  /**
   * Recount the wall cells after a bulk rewrite of the wall layer (resize,
   * labyrinth, scatter). Single-cell edits adjust `wallCount` directly.
   */
  private recountWalls(): void {
    let walls = 0;
    for (let i = 0; i < this.staticCost.length; i++) {
      if (this.staticCost[i] === COST_IMPASSABLE) {
        walls++;
      }
    }
    this.wallCount = walls;
  }

  isCustomized(): boolean {
    return (
      this.wallCount > 0 ||
      this.obstacles.length > 0 ||
      this.target !== null ||
      this.mobs.length > 0 ||
      this.terrain.some(cost => cost !== COST_MIN)
    );
  }

  exportScene(): SharedScene {
    return sharedSandbox(
      this.crowdHandling ? 'crowdSandbox' : 'sandbox',
      this.exportLayout(),
      this.target,
      this.mobs.map(mob => ({ x: mob.spawnX / CELL_SIZE, y: mob.spawnY / CELL_SIZE, speed: mob.speed / CELL_SIZE })),
    );
  }

  importScene(shared: SharedScene): void {
    if (shared.scene === 'crowds') {
      throw new Error('The Sandbox only loads shared Sandbox scenes.');
    }
    this.setCrowdHandling(shared.scene === 'crowdSandbox');
    if (this.cols === 0) {
      this.pendingSandbox = shared;
      return;
    }
    this.importLayout(shared);
    this.dropMobs(() => true);
    const { target } = shared;
    this.target = target && !this.cellBlocked(target.ne, target.se) ? target : null;
    this.markDirty();
    for (const { x, y, speed } of shared.mobs) {
      if (this.canPlaceMob(x * CELL_SIZE, y * CELL_SIZE)) {
        const pxPerSecond = Math.min(MOB_SPEED_MAX, Math.max(MOB_SPEED_MIN, speed * CELL_SIZE));
        this.spawnMob(x * CELL_SIZE, y * CELL_SIZE, pxPerSecond, -1);
      }
    }
  }

  exportLayout(): SharedLayout {
    const map = Array.from({ length: this.rows }, (_, se) =>
      Array.from({ length: this.cols }, (_, ne) => {
        const idx = ne + se * this.cols;
        return mapChar(this.staticCost[idx] === COST_IMPASSABLE, this.terrain[idx]!);
      }).join(''),
    );
    const obstacles = this.obstacles.map(({ x, y, patrol }) => ({
      x: x / CELL_SIZE,
      y: y / CELL_SIZE,
      ...(patrol && {
        patrol: {
          ax: patrol.ax / CELL_SIZE,
          ay: patrol.ay / CELL_SIZE,
          bx: patrol.bx / CELL_SIZE,
          by: patrol.by / CELL_SIZE,
        },
      }),
    }));
    return { map, obstacles };
  }

  importLayout({ map, obstacles }: SharedLayout): void {
    this.labyrinth = null;
    this.patrolAnchor = null;
    this.staticCost.fill(COST_MIN);
    this.terrain.fill(COST_MIN);
    this.heights.fill(0);
    this.heightsVersion++;
    map.slice(0, this.rows).forEach((row, se) => {
      [...row.slice(0, this.cols)].forEach((char, ne) => {
        const { wall, terrainCost } = mapCell(char);
        this.staticCost[ne + se * this.cols] = wall ? COST_IMPASSABLE : COST_MIN;
        this.terrain[ne + se * this.cols] = terrainCost ?? COST_MIN;
      });
    });
    this.recountWalls();
    const inWorld = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < this.viewCols * CELL_SIZE && y < this.viewRows * CELL_SIZE;
    this.obstacles.length = 0;
    for (const { x, y, patrol } of obstacles) {
      const route = patrol && {
        ax: patrol.ax * CELL_SIZE,
        ay: patrol.ay * CELL_SIZE,
        bx: patrol.bx * CELL_SIZE,
        by: patrol.by * CELL_SIZE,
      };
      if (
        !inWorld(x * CELL_SIZE, y * CELL_SIZE) ||
        (route && !(inWorld(route.ax, route.ay) && inWorld(route.bx, route.by)))
      ) {
        continue;
      }
      this.obstacles.push({
        x: x * CELL_SIZE,
        y: y * CELL_SIZE,
        angle: route ? 0 : Math.random() * Math.PI * 2,
        speed: OBSTACLE_SPEED,
        size: OBSTACLE_SIZE,
        patrol: route ?? null,
        headingToB: true,
      });
    }
    this.gridDirtyAll = true;
    this.markCellsDirty(0, 0, this.cols - 1, this.rows - 1);
  }

  /** Place the target at a pixel position. Only free cells are valid. Returns true when placed. */
  setTargetAt(px: number, py: number): boolean {
    if (!this.canPlaceTarget(px, py)) {
      return false;
    }
    this.target = this.cellAt(px, py)!;
    this.markDirty();
    for (const mob of this.mobs) {
      this.sendToTarget(mob);
    }
    return true;
  }

  /** Spawn a mob at a pixel position. Only free cells are valid. */
  addMob(px: number, py: number): void {
    if (!this.canPlaceMob(px, py)) {
      return;
    }
    this.spawnMob(px, py, MOB_SPEED_MIN + Math.random() * (MOB_SPEED_MAX - MOB_SPEED_MIN), -1);
  }

  protected spawnMob(px: number, py: number, speed: number, group: number): Mob {
    const mob: Mob = {
      x: px,
      y: py,
      spawnX: px,
      spawnY: py,
      speed,
      trace: [],
      traceVersion: -1,
      route: null,
      blocked: false,
      agent: -1,
      group,
    };
    this.mobs.push(mob);
    this.addAgent(mob);
    return mob;
  }

  protected dropMobs(drop: (mob: Mob) => boolean): void {
    const keep = this.mobs.filter(m => !drop(m));
    for (const mob of this.mobs) {
      if (!keep.includes(mob) && mob.agent >= 0) {
        this.crowd?.removeAgent(mob.agent);
      }
    }
    this.mobs.length = 0;
    this.mobs.push(...keep);
  }

  /** Paint a wall cell. Drag-painting calls this repeatedly. Only free cells are valid. */
  paintWall(px: number, py: number): void {
    if (!this.canPlaceWall(px, py)) {
      return;
    }
    const cell = this.cellAt(px, py)!;
    const idx = cell.ne + cell.se * this.cols;
    if (this.staticCost[idx] !== COST_IMPASSABLE) {
      this.wallCount++;
    }
    this.staticCost[idx] = COST_IMPASSABLE;
    this.markCellsDirty(cell.ne, cell.se, cell.ne, cell.se);
  }

  /** Erase a wall cell. Right-click erasing calls this repeatedly. */
  eraseWall(px: number, py: number): void {
    const cell = this.cellAt(px, py);
    if (!cell) {
      return;
    }
    const idx = cell.ne + cell.se * this.cols;
    if (this.staticCost[idx] !== COST_IMPASSABLE) {
      return;
    }
    this.staticCost[idx] = COST_MIN;
    this.wallCount--;
    this.markCellsDirty(cell.ne, cell.se, cell.ne, cell.se);
  }

  /**
   * Paint a terrain cell, replacing any other terrain there. Drag-painting
   * calls this repeatedly. Every cell without a wall is valid.
   */
  paintTerrain(px: number, py: number, id: TerrainId): void {
    if (!this.canPlaceTerrain(px, py)) {
      return;
    }
    const cell = this.cellAt(px, py)!;
    const idx = cell.ne + cell.se * this.cols;
    const cost = terrainById(id).cost;
    if (this.terrain[idx] === cost) {
      return;
    }
    this.terrain[idx] = cost;
    this.markCellsDirty(cell.ne, cell.se, cell.ne, cell.se);
  }

  /** Turn a terrain cell back into free ground. Right-click erasing calls this repeatedly. */
  eraseTerrain(px: number, py: number): void {
    const cell = this.cellAt(px, py);
    if (!cell) {
      return;
    }
    const idx = cell.ne + cell.se * this.cols;
    if (this.terrain[idx] === COST_MIN) {
      return;
    }
    this.terrain[idx] = COST_MIN;
    this.markCellsDirty(cell.ne, cell.se, cell.ne, cell.se);
  }

  sculptGround(px: number, py: number, direction: 1 | -1): void {
    if (!this.cellAt(px, py)) {
      return;
    }
    const changed = sculpt(this.heights, this.cols, this.rows, px / CELL_SIZE, py / CELL_SIZE, direction * BRUSH_STEP);
    if (!changed) {
      return;
    }
    this.heightsVersion++;
    this.markCellsDirty(
      Math.max(0, changed.minNe - 1),
      Math.max(0, changed.minSe - 1),
      Math.min(this.cols - 1, changed.maxNe + 1),
      Math.min(this.rows - 1, changed.maxSe + 1),
    );
  }

  generateHills(random: () => number = Math.random): void {
    this.setHeights(generateHills(this.cols, this.rows, random));
  }

  flattenGround(): void {
    this.setHeights(new Float32Array(this.cols * this.rows));
  }

  setHeights(heights: Float32Array): void {
    if (this.cols === 0 || this.rows === 0) {
      return;
    }
    this.heights.set(heights);
    this.heightsVersion++;
    this.markCellsDirty(0, 0, this.cols - 1, this.rows - 1);
  }

  addMovingObstacle(px: number, py: number): void {
    if (!this.canPlaceMovingObstacle(px, py)) {
      return;
    }
    this.obstacles.push({
      x: px,
      y: py,
      angle: Math.random() * Math.PI * 2,
      speed: OBSTACLE_SPEED,
      size: OBSTACLE_SIZE,
      patrol: null,
      headingToB: true,
    });
    this.markObstacleCellsDirty(px, py, OBSTACLE_SIZE);
  }

  /** First endpoint of the patrol route being placed, null once complete or cancelled. */
  getPatrolAnchor(): { x: number; y: number } | null {
    return this.patrolAnchor;
  }

  /**
   * First click of the patrol placement: anchors endpoint A. The second
   * click (`addPatrolObstacle`) sets endpoint B and spawns the obstacle.
   */
  beginPatrolObstacle(px: number, py: number): void {
    if (!this.canPlacePatrolObstacle(px, py)) {
      return;
    }
    this.patrolAnchor = { x: px, y: py };
  }

  /**
   * Second click of the patrol placement: sets endpoint B and spawns an
   * obstacle pendling between A and B. Without an anchor it begins the
   * route instead. Returns true when the obstacle was spawned.
   */
  addPatrolObstacle(px: number, py: number): boolean {
    const anchor = this.patrolAnchor;
    if (!anchor) {
      this.beginPatrolObstacle(px, py);
      return false;
    }
    if (!this.canPlacePatrolObstacle(px, py)) {
      return false;
    }

    this.obstacles.push({
      x: anchor.x,
      y: anchor.y,
      angle: 0,
      speed: OBSTACLE_SPEED,
      size: OBSTACLE_SIZE,
      patrol: { ax: anchor.x, ay: anchor.y, bx: px, by: py },
      headingToB: true,
    });
    this.patrolAnchor = null;
    this.markObstacleCellsDirty(anchor.x, anchor.y, OBSTACLE_SIZE);
    return true;
  }

  /** Abandon a half-placed patrol route (mode switch, pointer leaving the canvas). */
  cancelPatrolAnchor(): void {
    this.patrolAnchor = null;
  }

  /**
   * True when a patrol endpoint can sit at the pixel position: the click
   * must be inside the world and the endpoint's obstacle-sized box must not
   * cover a wall, the target or another obstacle.
   */
  canPlacePatrolObstacle(px: number, py: number): boolean {
    if (!this.cellAt(px, py)) {
      return false;
    }
    if (this.blockedForObstacle(px, py)) {
      return false;
    }
    const half = OBSTACLE_SIZE / 2;
    for (const o of this.obstacles) {
      const dx = Math.abs(o.x - px);
      const dy = Math.abs(o.y - py);
      if (dx < half + o.size / 2 && dy < half + o.size / 2) {
        return false;
      }
    }
    return true;
  }

  /** Remove the moving obstacle covering the position, if any. */
  removeMovingObstacle(px: number, py: number): void {
    const idx = this.obstacles.findIndex(o => coversObstacle(o, px, py));
    if (idx < 0) {
      return;
    }
    const removed = this.obstacles.splice(idx, 1)[0];
    if (removed === undefined) {
      return;
    }
    this.markObstacleCellsDirty(removed.x, removed.y, removed.size);
  }

  /** Remove the mob covering the position, if any. */
  removeMob(px: number, py: number): void {
    this.dropMobs(m => Math.hypot(m.x - px, m.y - py) <= MOB_RADIUS);
  }

  // --- Placement previews: the predicates behind the canvas cursor overlay. ---

  /**
   * True when the cell is taken: wall, moving obstacle, target or mob —
   * nothing can be placed on top of another object.
   */
  private cellOccupied(ne: number, se: number): boolean {
    if (this.cellBlocked(ne, se)) {
      return true;
    }
    if (this.target && this.target.ne === ne && this.target.se === se) {
      return true;
    }

    for (const m of this.mobs) {
      if (Math.floor(m.x / CELL_SIZE) === ne && Math.floor(m.y / CELL_SIZE) === se) {
        return true;
      }
    }

    return false;
  }

  /**
   * True when a cell is impassable to mobs: outside the world, a painted wall,
   * a cliff or a cell currently covered by a moving obstacle. Checked against live
   * positions, not the cost layer — that is only re-stamped on the planning
   * tick, and steering must react between ticks.
   */
  protected cellBlocked(ne: number, se: number): boolean {
    if (ne < 0 || se < 0 || ne >= this.viewCols || se >= this.viewRows) {
      return true;
    }
    if (this.staticCost[ne + se * this.cols] === COST_IMPASSABLE || this.isCliffCell(ne, se)) {
      return true;
    }
    for (const o of this.obstacles) {
      const half = o.size / 2;
      if (
        ne >= Math.floor((o.x - half) / CELL_SIZE) &&
        ne <= Math.floor((o.x + half) / CELL_SIZE) &&
        se >= Math.floor((o.y - half) / CELL_SIZE) &&
        se <= Math.floor((o.y + half) / CELL_SIZE)
      ) {
        return true;
      }
    }
    return false;
  }

  /** True when the target can be placed at the pixel position. */
  canPlaceTarget(px: number, py: number): boolean {
    const cell = this.cellAt(px, py);
    if (!cell) {
      return false;
    }
    return !this.cellOccupied(cell.ne, cell.se);
  }

  /** True when a mob can be spawned at the pixel position. */
  canPlaceMob(px: number, py: number): boolean {
    const cell = this.cellAt(px, py);
    if (!cell) {
      return false;
    }
    return !this.cellOccupied(cell.ne, cell.se);
  }

  /** True when a wall can be painted at the pixel position. */
  canPlaceWall(px: number, py: number): boolean {
    const cell = this.cellAt(px, py);
    if (!cell) {
      return false;
    }
    return !this.cellOccupied(cell.ne, cell.se);
  }

  /**
   * True when terrain can be painted at the pixel position: any cell without
   * a wall. Terrain is ground, so the target, mobs and moving obstacles may
   * stand on it.
   */
  canPlaceTerrain(px: number, py: number): boolean {
    const cell = this.cellAt(px, py);
    if (!cell) {
      return false;
    }
    return this.staticCost[cell.ne + cell.se * this.cols] !== COST_IMPASSABLE;
  }

  /**
   * True when a moving obstacle can be added at the pixel position: every
   * cell its box covers must be free.
   */
  canPlaceMovingObstacle(px: number, py: number): boolean {
    if (!this.cellAt(px, py)) {
      return false;
    }
    const half = OBSTACLE_SIZE / 2;
    const neStart = Math.max(0, Math.floor((px - half) / CELL_SIZE));
    const neEnd = Math.min(this.cols - 1, Math.floor((px + half) / CELL_SIZE));
    const seStart = Math.max(0, Math.floor((py - half) / CELL_SIZE));
    const seEnd = Math.min(this.rows - 1, Math.floor((py + half) / CELL_SIZE));
    for (let se = seStart; se <= seEnd; se++) {
      for (let ne = neStart; ne <= neEnd; ne++) {
        if (this.cellOccupied(ne, se)) {
          return false;
        }
      }
    }
    return true;
  }

  /** Wall cell at the pixel position — the erase candidate of the obstacle mode. */
  wallAt(px: number, py: number): Waypoint | null {
    const cell = this.cellAt(px, py);
    if (!cell) {
      return null;
    }
    if (this.staticCost[cell.ne + cell.se * this.cols] !== COST_IMPASSABLE) {
      return null;
    }
    return cell;
  }

  /**
   * Cell at the pixel position painted with the given terrain — the erase
   * candidate of that terrain's mode. Other terrain is not: painting over it
   * replaces it.
   */
  terrainAt(px: number, py: number, id: TerrainId): Waypoint | null {
    const cell = this.cellAt(px, py);
    if (!cell) {
      return null;
    }
    const idx = cell.ne + cell.se * this.cols;
    if (this.staticCost[idx] === COST_IMPASSABLE || this.terrain[idx] !== terrainById(id).cost) {
      return null;
    }
    return cell;
  }

  /** Moving obstacle covering the pixel position, if any. */
  movingObstacleAt(px: number, py: number): MovingObstacle | null {
    for (const o of this.obstacles) {
      if (coversObstacle(o, px, py)) {
        return o;
      }
    }
    return null;
  }

  /** Mob covering the pixel position, if any. */
  mobAt(px: number, py: number): Mob | null {
    for (const m of this.mobs) {
      if (Math.hypot(m.x - px, m.y - py) <= MOB_RADIUS) {
        return m;
      }
    }
    return null;
  }

  /**
   * Advance the simulation. Movement runs every frame; grid rebuild and
   * route refresh run on the slower planning tick.
   */
  step(dtMs: number, nowMs: number): void {
    const dt = this.paused ? 0 : (Math.min(dtMs, 50) / 1000) * this.timeScale;
    this.elapsedMs += dtMs;

    this.perf.begin('Obstacles');
    this.moveObstacles(dt);
    this.perf.end('Obstacles');

    this.plan(nowMs);

    this.perf.begin('Mobs');
    this.moveMobs(dt);
    this.perf.end('Mobs');
  }

  private markDirty(): void {
    this.costDirty = true;
    this.version++;
  }

  /**
   * Mark a cell range as changed and invalidate the routes. The range
   * is accumulated across frames and consumed by the planning tick, which
   * rebuilds only the sectors under it.
   */
  private markCellsDirty(minNe: number, minSe: number, maxNe: number, maxSe: number): void {
    if (this.dirtyMaxNe < this.dirtyMinNe) {
      this.dirtyMinNe = minNe;
      this.dirtyMaxNe = maxNe;
      this.dirtyMinSe = minSe;
      this.dirtyMaxSe = maxSe;
    } else {
      this.dirtyMinNe = Math.min(this.dirtyMinNe, minNe);
      this.dirtyMaxNe = Math.max(this.dirtyMaxNe, maxNe);
      this.dirtyMinSe = Math.min(this.dirtyMinSe, minSe);
      this.dirtyMaxSe = Math.max(this.dirtyMaxSe, maxSe);
    }
    this.costDirty = true;
    this.version++;
  }

  /** Mark the cells covered by an obstacle's bounding box as dirty. */
  private markObstacleCellsDirty(px: number, py: number, size: number): void {
    const half = size / 2;
    const neStart = Math.max(0, Math.floor((px - half) / CELL_SIZE));
    const neEnd = Math.min(this.cols - 1, Math.floor((px + half) / CELL_SIZE));
    const seStart = Math.max(0, Math.floor((py - half) / CELL_SIZE));
    const seEnd = Math.min(this.rows - 1, Math.floor((py + half) / CELL_SIZE));
    if (neEnd < neStart || seEnd < seStart) {
      return;
    }
    this.markCellsDirty(neStart, seStart, neEnd, seEnd);
  }

  /** True when a cell range is tracked as dirty, and its covering sectors. */
  private popDirtySectors(): Sector[] | null {
    if (this.dirtyMaxNe < this.dirtyMinNe || !this.grid) {
      this.dirtyMinNe = 0;
      this.dirtyMaxNe = -1;
      return null;
    }

    const minSectorX = Math.floor(this.dirtyMinNe / SECTOR_SIZE);
    const maxSectorX = Math.floor(this.dirtyMaxNe / SECTOR_SIZE);
    const minSectorY = Math.floor(this.dirtyMinSe / SECTOR_SIZE);
    const maxSectorY = Math.floor(this.dirtyMaxSe / SECTOR_SIZE);

    const sectors: Sector[] = [];
    for (let sy = minSectorY; sy <= maxSectorY; sy++) {
      for (let sx = minSectorX; sx <= maxSectorX; sx++) {
        const sector = this.grid.getSector(sx, sy);
        if (sector) {
          sectors.push(sector);
        }
      }
    }

    this.dirtyMinNe = 0;
    this.dirtyMaxNe = -1;
    return sectors;
  }

  protected cellAt(px: number, py: number): Waypoint | null {
    const ne = Math.floor(px / CELL_SIZE);
    const se = Math.floor(py / CELL_SIZE);
    if (ne < 0 || se < 0 || ne >= this.cols || se >= this.rows) {
      return null;
    }
    return { ne, se };
  }

  /** True when an obstacle-sized box at (px, py) overlaps the target cell. */
  private coversTarget(px: number, py: number): boolean {
    const target = this.target;
    if (!target) {
      return false;
    }
    const half = OBSTACLE_SIZE / 2;
    return (
      target.ne >= Math.floor((px - half) / CELL_SIZE) &&
      target.ne <= Math.floor((px + half) / CELL_SIZE) &&
      target.se >= Math.floor((py - half) / CELL_SIZE) &&
      target.se <= Math.floor((py + half) / CELL_SIZE)
    );
  }

  /** True when a position is blocked for a moving obstacle: wall or target cell. */
  private blockedForObstacle(px: number, py: number): boolean {
    return this.hitsWall(px, py) || this.coversTarget(px, py);
  }

  private moveObstacles(dt: number): void {
    const w = this.viewCols * CELL_SIZE;
    const h = this.viewRows * CELL_SIZE;
    const margin = OBSTACLE_SIZE / 2 + 2;

    for (const o of this.obstacles) {
      const prevNe = Math.floor(o.x / CELL_SIZE);
      const prevSe = Math.floor(o.y / CELL_SIZE);
      // A wall painted on top of an obstacle must not trap it: moves out of
      // an already-hit wall are allowed, only fresh entries bounce.
      const stuck = this.hitsWall(o.x, o.y);

      if (o.patrol) {
        this.movePatrolObstacle(o, stuck, dt);
      } else {
        const stepX = Math.cos(o.angle) * o.speed * dt;
        const stepY = Math.sin(o.angle) * o.speed * dt;

        // Walls and the target cell are checked one axis at a time, so a
        // diagonal hit still lets the obstacle slide along the blocker
        // instead of sticking to it.
        o.x += stepX;
        if (!stuck && this.blockedForObstacle(o.x, o.y)) {
          o.x -= stepX;
          o.angle = Math.PI - o.angle;
        }

        o.y += stepY;
        if (!stuck && this.blockedForObstacle(o.x, o.y)) {
          o.y -= stepY;
          o.angle = -o.angle;
        }

        // Bounce off the world edges.
        if (o.x < margin || o.x > w - margin) {
          o.angle = Math.PI - o.angle;
          o.x = Math.min(Math.max(o.x, margin), w - margin);
        }
        if (o.y < margin || o.y > h - margin) {
          o.angle = -o.angle;
          o.y = Math.min(Math.max(o.y, margin), h - margin);
        }
      }

      // Only a cell change alters the cost layer, so only that needs a rebuild.
      const nextNe = Math.floor(o.x / CELL_SIZE);
      const nextSe = Math.floor(o.y / CELL_SIZE);
      if (nextNe !== prevNe || nextSe !== prevSe) {
        // Both the cells the box left and the ones it now covers changed.
        const half = o.size / 2;
        const minNe = Math.max(0, Math.min(prevNe, nextNe) - Math.ceil(half / CELL_SIZE));
        const maxNe = Math.min(this.cols - 1, Math.max(prevNe, nextNe) + Math.ceil(half / CELL_SIZE));
        const minSe = Math.max(0, Math.min(prevSe, nextSe) - Math.ceil(half / CELL_SIZE));
        const maxSe = Math.min(this.rows - 1, Math.max(prevSe, nextSe) + Math.ceil(half / CELL_SIZE));
        this.markCellsDirty(minNe, minSe, maxNe, maxSe);
      }
    }
  }

  /**
   * Move a patrolling obstacle along its route, at most to the endpoint it
   * is heading for — the remainder of a frame's step carries into the swing
   * back, so the speed stays constant through the turn. Walls block like
   * they do for free-floating obstacles: the slide stops at the blocker and
   * continues (or turns) once it is past.
   */
  private movePatrolObstacle(o: MovingObstacle, stuck: boolean, dt: number): void {
    const route = o.patrol!;
    let remaining = o.speed * dt;

    // Turn leftovers of an oversized frame step into the next swing.
    while (remaining > 0) {
      const toX = o.headingToB ? route.bx : route.ax;
      const toY = o.headingToB ? route.by : route.ay;
      const dx = toX - o.x;
      const dy = toY - o.y;
      const dist = Math.hypot(dx, dy);

      if (dist <= remaining) {
        o.x = toX;
        o.y = toY;
        remaining -= dist;
        o.headingToB = !o.headingToB;
        // A degenerate route (both endpoints equal) must not spin the loop.
        if (dist < 0.001) {
          break;
        }
        continue;
      }

      const stepX = (dx / dist) * remaining;
      const stepY = (dy / dist) * remaining;

      o.x += stepX;
      if (!stuck && this.blockedForObstacle(o.x, o.y)) {
        o.x -= stepX;
        break;
      }

      o.y += stepY;
      if (!stuck && this.blockedForObstacle(o.x, o.y)) {
        o.y -= stepY;
        break;
      }

      remaining = 0;
    }
  }

  private plan(nowMs: number): void {
    if (nowMs - this.lastPlanMs < this.crowdSettings.planningInterval) {
      return;
    }
    this.lastPlanMs = nowMs;

    if (this.costDirty) {
      this.costDirty = false;
      this.perf.begin('Grid');
      this.rebuildGrid();
      this.perf.end('Grid');
    }

    if (this.crowd && this.planVersion !== this.version) {
      this.planVersion = this.version;
      this.perf.begin('Flow');
      this.crowd.plan();
      this.perf.end('Flow');
    }
    if (!this.crowdHandling && this.planVersion !== this.version) {
      this.planVersion = this.version;
      this.directRoutes.clear();
    }
    this.refreshRoutes();
    this.flowOverlayStale = true;

    this.updateGraphCounters();

    if (this.mobs.length === 0) {
      this.perf.setCounter('Traces', 0);
      return;
    }

    // Round-robin, so a large crowd spreads over ticks. Mobs whose trace
    // predates the current version go first: a fresh spawn (traceVersion
    // -1) or a mob whose route a repaint invalidated must not wait a full
    // round-robin cycle for its first valid flow.
    const staleFirst: Mob[] = [];
    const rest: Mob[] = [];
    for (const mob of this.mobs) {
      (mob.traceVersion < this.version ? staleFirst : rest).push(mob);
    }

    this.perf.begin('Traces');
    let traced = 0;
    for (const mob of staleFirst) {
      if (traced >= TRACES_PER_TICK) {
        break;
      }
      this.traceMob(mob);
      traced++;
    }
    // The round-robin cursor only walks the up-to-date mobs, so it never
    // skips past the stale ones above.
    const roundRobin = Math.min(TRACES_PER_TICK - traced, rest.length);
    for (let i = 0; i < roundRobin; i++) {
      this.traceMob(rest[(this.traceCursor + i) % rest.length]!);
    }
    traced += roundRobin;
    this.perf.end('Traces');
    this.perf.setCounter('Traces', traced);
    if (rest.length > 0) {
      this.traceCursor = (this.traceCursor + roundRobin) % rest.length;
    }
  }

  /**
   * Sync the grid to the current cost layer, rebuilding only the sectors under
   * the dirty cells.
   */
  private rebuildGrid(): void {
    if (this.cols === 0 || this.rows === 0) {
      return;
    }

    // First build ever, or the layer size changed — create every sector from scratch.
    const dirtyAll = this.gridDirtyAll;
    this.gridDirtyAll = false;
    if (!this.grid || dirtyAll) {
      this.dirtyMinNe = 0;
      this.dirtyMaxNe = -1;
      this.restampAndBuildFullGrid();
      return;
    }

    const dirtySectors = this.popDirtySectors() ?? [];
    if (dirtySectors.length === 0) {
      // No cell changed (e.g. a target move): the cost fields and portals
      // are current.
      return;
    }

    // Cells that left an obstacle's box turn walkable again; cells it now
    // covers turn impassable. Everything else keeps its stamped value.
    this.restampDirtyCells(dirtySectors);

    // Hand every cell of the dirty sectors to the grid. updateCosts writes
    // only cells whose cost differs, through setCost(), so each touched
    // CostField bumps its version; sectors left unchanged keep theirs, and
    // with it the fields the pathfinder has cached for them.
    const rect = this.dirtyRectOf(dirtySectors);
    const changes: { ne: number; se: number; cost: number }[] = [];
    for (let se = rect.minSe; se <= rect.maxSe; se++) {
      for (let ne = rect.minNe; ne <= rect.maxNe; ne++) {
        changes.push({ ne, se, cost: this.dynamicCost[ne + se * this.cols]! });
      }
    }
    if (this.crowd) {
      this.crowd.applyTerrain(changes);
    } else {
      this.grid.updateCosts(changes);
    }
  }

  /** Build the initial grid: full cost copy, portals, portal nodes. */
  private restampAndBuildFullGrid(): void {
    for (let idx = 0; idx < this.dynamicCost.length; idx++) {
      this.dynamicCost[idx] = this.groundCost(idx);
    }
    this.stampObstacles();

    const grid = buildGrid(this.dynamicCost, { width: this.cols, height: this.rows }, SECTOR_SIZE);
    // Replaces the previous grid, which has the same id; routes planned on it
    // are dropped with it.
    this.pathfinder.addGrid(grid);
    this.grid = grid;
    this.rebuildCrowd();
  }

  /**
   * Re-stamp the dynamic cost layer under the dirty sectors: clear the
   * covered rectangle to the walls and terrain, then stamp every obstacle that
   * intersects it.
   */
  private restampDirtyCells(dirtySectors: Sector[]): void {
    const rect = this.dirtyRectOf(dirtySectors);
    for (let se = rect.minSe; se <= rect.maxSe; se++) {
      const rowStart = se * this.cols;
      for (let ne = rect.minNe; ne <= rect.maxNe; ne++) {
        this.dynamicCost[rowStart + ne] = this.groundCost(rowStart + ne);
      }
    }
    for (const o of this.obstacles) {
      const half = o.size / 2;
      const neStart = Math.max(rect.minNe, Math.floor((o.x - half) / CELL_SIZE));
      const neEnd = Math.min(rect.maxNe, Math.floor((o.x + half) / CELL_SIZE));
      const seStart = Math.max(rect.minSe, Math.floor((o.y - half) / CELL_SIZE));
      const seEnd = Math.min(rect.maxSe, Math.floor((o.y + half) / CELL_SIZE));
      if (neEnd < neStart || seEnd < seStart) {
        continue;
      }
      for (let se = seStart; se <= seEnd; se++) {
        for (let ne = neStart; ne <= neEnd; ne++) {
          this.dynamicCost[ne + se * this.cols] = COST_IMPASSABLE;
        }
      }
    }
  }

  /**
   * Cost of a cell without moving obstacles: impassable past the view, for a
   * wall or a cliff, else its terrain plus the slope surcharge.
   */
  private groundCost(idx: number): number {
    const ne = idx % this.cols;
    const se = (idx - ne) / this.cols;
    const outsideView = ne >= this.viewCols || se >= this.viewRows;
    if (outsideView || this.staticCost[idx] === COST_IMPASSABLE || this.isCliffCell(ne, se)) {
      return COST_IMPASSABLE;
    }
    return this.walkingCost(idx);
  }

  private walkingCost(idx: number): number {
    const ne = idx % this.cols;
    const se = (idx - ne) / this.cols;
    return Math.min(
      COST_MAX,
      this.terrain[idx]! + slopeSurcharge(steepness(this.heights, this.cols, this.rows, ne, se)),
    );
  }

  /** Bounding rectangle of the dirty sectors, in cells. */
  private dirtyRectOf(dirtySectors: Sector[]): { minNe: number; minSe: number; maxNe: number; maxSe: number } {
    let minNe = this.cols;
    let minSe = this.rows;
    let maxNe = -1;
    let maxSe = -1;
    for (const sector of dirtySectors) {
      const position = sector.getPosition();
      minNe = Math.min(minNe, position.x * SECTOR_SIZE);
      minSe = Math.min(minSe, position.y * SECTOR_SIZE);
      maxNe = Math.max(maxNe, position.x * SECTOR_SIZE + SECTOR_SIZE - 1);
      maxSe = Math.max(maxSe, position.y * SECTOR_SIZE + SECTOR_SIZE - 1);
    }
    return { minNe, minSe, maxNe, maxSe };
  }

  /** True when any cell covered by the obstacle's bounding box is a wall. */
  private hitsWall(px: number, py: number): boolean {
    const half = OBSTACLE_SIZE / 2;
    const neStart = Math.max(0, Math.floor((px - half) / CELL_SIZE));
    const neEnd = Math.min(this.cols - 1, Math.floor((px + half) / CELL_SIZE));
    const seStart = Math.max(0, Math.floor((py - half) / CELL_SIZE));
    const seEnd = Math.min(this.rows - 1, Math.floor((py + half) / CELL_SIZE));
    for (let se = seStart; se <= seEnd; se++) {
      for (let ne = neStart; ne <= neEnd; ne++) {
        if (this.staticCost[ne + se * this.cols] === COST_IMPASSABLE) {
          return true;
        }
      }
    }
    return false;
  }

  /** Write the cells covered by moving obstacles into the dynamic layer. */
  private stampObstacles(): void {
    for (const o of this.obstacles) {
      const half = o.size / 2;
      const neStart = Math.max(0, Math.floor((o.x - half) / CELL_SIZE));
      const neEnd = Math.min(this.cols - 1, Math.floor((o.x + half) / CELL_SIZE));
      const seStart = Math.max(0, Math.floor((o.y - half) / CELL_SIZE));
      const seEnd = Math.min(this.rows - 1, Math.floor((o.y + half) / CELL_SIZE));
      for (let se = seStart; se <= seEnd; se++) {
        for (let ne = neStart; ne <= neEnd; ne++) {
          this.dynamicCost[ne + se * this.cols] = COST_IMPASSABLE;
        }
      }
    }
  }

  private refreshRoutes(): void {
    const fields = new Set<FlowField>();
    for (const mob of this.mobs) {
      const route = this.crowdHandling ? this.guidedRoute(mob) : this.directRoute(mob);
      if (route !== mob.route) {
        mob.route = route;
        mob.traceVersion = -1;
      }
      for (const step of route?.getSteps() ?? []) {
        fields.add(step.flowField);
      }
    }
    this.perf.setCounter('Fields', fields.size);
  }

  private guidedRoute(mob: Mob): FlowRoute | null {
    const guidance = this.guidance;
    return mob.agent >= 0 && guidance instanceof FlowRouteGuidance ? guidance.getRoute(mob.agent) : null;
  }

  private directRoute(mob: Mob): FlowRoute | null {
    const grid = this.grid;
    const target = this.target;
    const cell = this.cellAt(mob.x, mob.y);
    const sector = cell && grid?.getSectorAt(cell.ne, cell.se);
    if (!cell || !sector || !target) {
      return null;
    }
    const { localNe, localSe } = grid!.globalToLocal(cell.ne, cell.se);
    const area = sector.getAreas()[localNe + localSe * SECTOR_SIZE]!;
    if (area === 0) {
      return null;
    }
    const key = sector.getId() * (SECTOR_SIZE * SECTOR_SIZE + 1) + area;
    let route = this.directRoutes.get(key);
    if (route === undefined) {
      route = this.pathfinder.getFlowRoute({ gridId: grid!.getId(), start: cell, target });
      this.directRoutes.set(key, route);
    }
    return route;
  }

  /** Size of the structures the planning tick works on, for the perf panel. */
  private updateGraphCounters(): void {
    const sectors = this.grid?.getSectors() ?? [];
    let portals = 0;
    for (const sector of sectors) {
      portals += sector.getPortals().length;
    }
    // Every portal belongs to two sectors, so the per-sector sum counts it twice.
    this.perf.setCounter('Sectors', sectors.length);
    this.perf.setCounter('Portals', portals / 2);
    this.perf.setCounter('Cells', this.cols * this.rows);
    this.perf.setCounter('Mobs', this.mobs.length);
  }

  /**
   * Follow the mob's route from its cell to the target. The trace is the line
   * drawn on the canvas; `blocked` means the library has no way to the target.
   */
  private traceMob(mob: Mob): void {
    mob.traceVersion = this.version;

    const target = this.goalFor(mob);
    const start = this.cellAt(mob.x, mob.y);
    if (!target || !start) {
      mob.trace = [];
      mob.blocked = target !== null;
      return;
    }

    const trace: Waypoint[] = [start];
    const guidance = this.guidance;
    if (guidance && !(guidance instanceof FlowRouteGuidance)) {
      const path = mob.agent >= 0 ? guidance.getPath(mob.agent) : null;
      mob.trace = path ? [start, ...path] : trace;
      mob.blocked = this.unreachable(mob);
      return;
    }
    const route = mob.route;
    if (!route) {
      const approach = this.straightApproach(mob, start);
      mob.trace = approach ? [start, approach] : trace;
      mob.blocked = this.unreachable(mob);
      return;
    }

    // A route visits a cell at most once, so the cell count bounds the walk.
    let current = start;
    const maxSteps = this.cols * this.rows;
    for (let i = 0; i < maxSteps; i++) {
      if (current.ne === target.ne && current.se === target.se) {
        mob.trace = trace;
        mob.blocked = false;
        return;
      }
      const next = route.next(current.ne, current.se);
      if (!next) {
        break;
      }
      trace.push(next);
      current = next;
    }

    mob.trace = trace;
    mob.blocked = this.unreachable(mob);
  }

  private unreachable(mob: Mob): boolean {
    if (!this.crowdHandling) {
      return true;
    }
    return mob.agent >= 0 && this.crowd?.getState(mob.agent) === 'UNREACHABLE';
  }

  /** Nearest cell a mob in a blocked cell can walk to, by breadth-first search. */
  protected nearestFreeCell(from: Waypoint): Waypoint | null {
    if (!this.cellBlocked(from.ne, from.se)) {
      return from;
    }

    const visited = new Set<number>([from.ne + from.se * this.cols]);
    const queue: Waypoint[] = [from];

    while (queue.length > 0) {
      const cell = queue.shift()!;
      for (const neighbour of [
        { ne: cell.ne - 1, se: cell.se },
        { ne: cell.ne + 1, se: cell.se },
        { ne: cell.ne, se: cell.se - 1 },
        { ne: cell.ne, se: cell.se + 1 },
      ]) {
        if (neighbour.ne < 0 || neighbour.se < 0 || neighbour.ne >= this.cols || neighbour.se >= this.rows) {
          continue;
        }
        const key = neighbour.ne + neighbour.se * this.cols;
        if (visited.has(key)) {
          continue;
        }
        visited.add(key);
        if (!this.cellBlocked(neighbour.ne, neighbour.se)) {
          return neighbour;
        }
        queue.push(neighbour);
      }
    }

    return null;
  }

  private moveMobs(dt: number): void {
    if (!this.crowdHandling) {
      this.moveMobsAlongRoutes(dt);
      return;
    }
    const crowd = this.crowd;
    if (!crowd) {
      return;
    }
    const maxSteps = MAX_CROWD_STEPS * Math.max(1, Math.ceil(this.timeScale));
    this.crowdAccumulator = Math.min(this.crowdAccumulator + dt, CROWD_TIMESTEP * maxSteps);
    this.obstacleViews = this.obstacles.map(o => ({
      x: o.x / CELL_SIZE,
      y: o.y / CELL_SIZE,
      half: o.size / 2 / CELL_SIZE,
    }));

    while (this.crowdAccumulator >= CROWD_TIMESTEP) {
      this.crowdAccumulator -= CROWD_TIMESTEP;
      for (const mob of this.mobs) {
        crowd.setMaxSpeed(mob.agent, this.agentSpeed(crowd, mob));
      }
      crowd.step();
      this.determinismCheck?.afterStep();
      for (const mob of this.mobs) {
        if (crowd.hasArrived(mob.agent)) {
          this.onArrived(mob);
        }
      }
    }

    const p = { x: 0, y: 0 };
    for (const mob of this.mobs) {
      crowd.getPosition(mob.agent, p);
      mob.x = p.x * CELL_SIZE;
      mob.y = p.y * CELL_SIZE;
    }
    this.refreshRoutes();
    if (this.determinismCheck?.done) {
      this.stopDeterminismCheck();
    }
  }

  private moveMobsAlongRoutes(dt: number): void {
    const target = this.target;
    if (!target) {
      return;
    }
    this.refreshRoutes();
    const targetX = target.ne * CELL_SIZE + CELL_SIZE / 2;
    const targetY = target.se * CELL_SIZE + CELL_SIZE / 2;
    for (const mob of this.mobs) {
      const cell = this.cellAt(mob.x, mob.y);
      if (!cell) {
        continue;
      }
      const stuck = this.cellBlocked(cell.ne, cell.se);
      const inTarget = cell.ne === target.ne && cell.se === target.se;
      const aim = inTarget ? target : stuck ? this.nearestFreeCell(cell) : (mob.route?.next(cell.ne, cell.se) ?? null);
      const aimX = aim ? (inTarget ? targetX : aim.ne * CELL_SIZE + CELL_SIZE / 2) : mob.x;
      const aimY = aim ? (inTarget ? targetY : aim.se * CELL_SIZE + CELL_SIZE / 2) : mob.y;
      const speed = stuck ? mob.speed : mob.speed * terrainSpeedFactor(this.terrain[cell.ne + cell.se * this.cols]!);
      const dist = Math.hypot(aimX - mob.x, aimY - mob.y);
      let vx = dist > 0.001 ? ((aimX - mob.x) / dist) * speed : 0;
      let vy = dist > 0.001 ? ((aimY - mob.y) / dist) * speed : 0;

      for (const o of this.obstacles) {
        const dx = mob.x - o.x;
        const dy = mob.y - o.y;
        const obstacleDist = Math.hypot(dx, dy);
        const minDist = o.size / 2 + MOB_RADIUS + 8;
        if (obstacleDist < minDist && obstacleDist > 0.001) {
          const push = ((minDist - obstacleDist) / minDist) * REPULSION_STRENGTH;
          vx += (dx / obstacleDist) * push;
          vy += (dy / obstacleDist) * push;
        }
      }

      const prevX = mob.x;
      mob.x += vx * dt;
      if (!stuck && this.cellBlocked(Math.floor(mob.x / CELL_SIZE), Math.floor(mob.y / CELL_SIZE))) {
        mob.x = prevX;
      }
      const prevY = mob.y;
      mob.y += vy * dt;
      if (!stuck && this.cellBlocked(Math.floor(mob.x / CELL_SIZE), Math.floor(mob.y / CELL_SIZE))) {
        mob.y = prevY;
      }

      if (Math.hypot(mob.x - targetX, mob.y - targetY) < ARRIVAL_DISTANCE) {
        this.onArrived(mob);
      }
    }
  }

  private straightApproach(mob: Mob, start: Waypoint): Waypoint | null {
    if (!this.crowd || mob.agent < 0 || this.crowd.getState(mob.agent) !== 'MOVING') {
      return null;
    }
    const target = this.crowd.getTarget(mob.agent);
    const cell = { ne: Math.floor(target.x), se: Math.floor(target.y) };
    return cell.ne === start.ne && cell.se === start.se ? null : cell;
  }

  private agentSpeed(crowd: CrowdSimulation, mob: Mob): number {
    const position = crowd.getPosition(mob.agent, this.agentPosition);
    const cell = this.cellAt(position.x * CELL_SIZE, position.y * CELL_SIZE);
    const cost = cell ? this.walkingCost(cell.ne + cell.se * this.cols) : COST_MIN;
    return (mob.speed * terrainSpeedFactor(cost)) / CELL_SIZE;
  }

  protected onArrived(mob: Mob): void {
    this.respawn(mob);
  }

  protected goalFor(_mob: Mob): Waypoint | null {
    return this.target;
  }

  protected goalsChanged(): void {
    this.markDirty();
  }

  protected hasArrived(mob: Mob): boolean {
    return this.crowd !== null && mob.agent >= 0 && this.crowd.hasArrived(mob.agent);
  }

  agentAnchors(mob: Mob): { readonly target: Vec2 | null; readonly home: Vec2 } | null {
    const crowd = this.crowd;
    if (!crowd || mob.agent < 0) {
      return null;
    }
    const toPx = (p: Vec2) => ({ x: p.x * CELL_SIZE, y: p.y * CELL_SIZE });
    const agents = crowd.agents;
    const hasGoal = agents.hasGoal(agents.indexOf(mob.agent));
    return { target: hasGoal ? toPx(crowd.getTarget(mob.agent)) : null, home: toPx(crowd.getHome(mob.agent)) };
  }

  agentState(mob: Mob): string | null {
    return this.crowd && mob.agent >= 0 ? this.crowd.getState(mob.agent) : null;
  }

  private respawn(mob: Mob): void {
    const crowd = this.crowd;
    if (crowd) {
      crowd.teleport(mob.agent, { x: mob.spawnX / CELL_SIZE, y: mob.spawnY / CELL_SIZE });
      this.sendToTarget(mob);
      const p = crowd.getPosition(mob.agent);
      mob.x = p.x * CELL_SIZE;
      mob.y = p.y * CELL_SIZE;
    } else {
      const spawn = this.cellAt(mob.spawnX, mob.spawnY);
      const free = spawn ? this.nearestFreeCell(spawn) : null;
      mob.x = free && free !== spawn ? free.ne * CELL_SIZE + CELL_SIZE / 2 : mob.spawnX;
      mob.y = free && free !== spawn ? free.se * CELL_SIZE + CELL_SIZE / 2 : mob.spawnY;
    }
    mob.trace = [];
    mob.traceVersion = -1;
  }

  protected sendToTarget(mob: Mob): void {
    if (mob.agent >= 0) {
      const goal = this.goalFor(mob);
      this.crowd?.setGoal(mob.agent, goal ? { ne: goal.ne, se: goal.se } : null);
    }
  }

  private addAgent(mob: Mob, velocity?: Vec2, arrived = false): void {
    if (!this.crowd) {
      mob.agent = -1;
      return;
    }
    const goal = this.goalFor(mob);
    mob.agent = this.crowd.addAgent({
      position: { x: mob.x / CELL_SIZE, y: mob.y / CELL_SIZE },
      radius: MOB_RADIUS / CELL_SIZE,
      maxSpeed: mob.speed / CELL_SIZE,
      group: Math.max(0, mob.group),
      ...(velocity ? { velocity } : {}),
      ...(goal ? { goal: { ne: goal.ne, se: goal.se }, arrived } : {}),
    });
    this.planVersion = -1;
  }

  private rebuildCrowd(): void {
    const velocities = new Map<Mob, Vec2>();
    const arrivedMobs = new Set<Mob>();
    for (const mob of this.mobs) {
      if (this.crowd && mob.agent >= 0) {
        velocities.set(mob, this.crowd.getVelocity(mob.agent));
        if (this.crowd.hasArrived(mob.agent)) {
          arrivedMobs.add(mob);
        }
      }
    }
    this.disposeCrowd();
    this.directRoutes.clear();
    this.planVersion = -1;
    for (const mob of this.mobs) {
      mob.traceVersion = -1;
    }
    if (!this.crowdHandling) {
      return;
    }
    const parts = createCrowd(this.pathfinder, this.grid!.getId(), this.crowdSettings, () => this.obstacleViews);
    this.crowdParts = parts;
    this.crowd = parts.simulation;
    this.guidance = parts.guidance;
    for (const mob of this.mobs) {
      this.addAgent(mob, velocities.get(mob), arrivedMobs.has(mob));
    }
  }

  private disposeCrowd(): void {
    this.stopDeterminismCheck();
    this.crowd?.dispose();
    this.crowd = null;
    this.guidance = null;
    this.crowdParts = null;
    this.crowdAccumulator = 0;
    for (const mob of this.mobs) {
      mob.agent = -1;
      mob.route = null;
    }
  }
}

/**
 * Share of its speed a mob keeps on a cell of the given cost: one cell of
 * cost `c` takes `c` times as long to cross as free ground, so the cheapest
 * route the library plans is also the fastest one to walk.
 */
export function terrainSpeedFactor(cost: number): number {
  return COST_MIN / Math.max(cost, COST_MIN);
}

/**
 * Copy a cell layer into a target of a new size, keeping the overlapping
 * top-left part. Target cells outside the old layer keep their value.
 */
function resizeLayer<Layer extends Uint8Array | Float32Array>(
  layer: Layer,
  oldCols: number,
  oldRows: number,
  target: Layer,
  cols: number,
): Layer {
  const copyCols = Math.min(cols, oldCols);
  const copyRows = Math.min(target.length / cols, oldRows);
  for (let y = 0; y < copyRows; y++) {
    target.set(layer.subarray(y * oldCols, y * oldCols + copyCols), y * cols);
  }
  return target;
}

/** True when a click at (px, py) lands inside the obstacle's bounding box. */
function coversObstacle(o: MovingObstacle, px: number, py: number): boolean {
  const half = o.size / 2;
  return px >= o.x - half && px <= o.x + half && py >= o.y - half && py <= o.y + half;
}
