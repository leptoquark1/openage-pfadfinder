import {
  buildGrid,
  COST_IMPASSABLE,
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
import {
  CELL_SIZE,
  type CellRange,
  cellCenter,
  cellsIn,
  cellsUnderBox,
  intersect,
  type Point,
  rangeContains,
  SECTOR_SIZE,
} from './geometry.js';
import { MapLayers } from './map-layers.js';
import { PerfMeter } from './perf.js';
import { type SharedLayout, type SharedMob, type SharedSandbox, type SharedScene, sharedSandbox } from './share.js';
import { type TerrainId, terrainById } from './terrain.js';

export { CELL_SIZE, SECTOR_SIZE } from './geometry.js';
export { SCATTER_RADIUS } from './scatter.js';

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

export class World {
  private readonly layers = new MapLayers();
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
  private patrolAnchor: Point | null = null;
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
    return this.layers.cols;
  }

  getRows(): number {
    return this.layers.rows;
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
    return this.layers.wallCosts;
  }

  /** Terrain layer: the cost of every cell without its wall, `COST_MIN` for free ground. */
  getTerrain(): Uint8Array {
    return this.layers.terrainCosts;
  }

  /**
   * Flow cells of the routes the mobs currently follow, per sector. Where
   * several routes cover a cell, the first one wins.
   */
  getFlowOverlay(): ReadonlyMap<SectorId, Uint8Array> {
    if (this.flowOverlayStale) {
      this.flowOverlayStale = false;
      this.rebuildFlowOverlay();
    }
    return this.flowOverlay;
  }

  private rebuildFlowOverlay(): void {
    this.flowOverlay.clear();
    const merged = new Set<FlowField>();
    for (const route of this.activeRoutes()) {
      for (const { sector, flowField } of route.getSteps()) {
        if (!merged.has(flowField)) {
          merged.add(flowField);
          this.mergeIntoFlowOverlay(sector.getId(), flowField.getCells());
        }
      }
    }
  }

  private mergeIntoFlowOverlay(sectorId: SectorId, source: Uint8Array): void {
    let cells = this.flowOverlay.get(sectorId);
    if (!cells) {
      cells = new Uint8Array(SECTOR_SIZE * SECTOR_SIZE);
      this.flowOverlay.set(sectorId, cells);
    }
    for (let i = 0; i < cells.length; i++) {
      if ((cells[i]! & FLOW_PATHABLE_MASK) === 0) {
        cells[i] = source[i]!;
      }
    }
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
    const grid = buildGrid(
      this.dynamicCost.slice(),
      { width: this.layers.cols, height: this.layers.rows },
      SECTOR_SIZE,
    );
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
      obstacles: this.layers.wallCount + this.obstacles.length,
      blocked,
      hasTarget: this.target !== null,
    };
  }

  /**
   * Fit the world to a viewport measured in cells. The grid is rounded up to
   * whole sectors; cells past the viewport stay impassable.
   */
  protected get viewCols(): number {
    return this.layers.viewCols;
  }

  protected get viewRows(): number {
    return this.layers.viewRows;
  }

  resize(viewCols: number, viewRows: number): void {
    if (viewCols === this.viewCols && viewRows === this.viewRows) {
      return;
    }
    this.layers.resize(viewCols, viewRows);
    if (this.dynamicCost.length !== this.layers.cols * this.layers.rows) {
      this.dynamicCost = new Uint8Array(this.layers.cols * this.layers.rows);
    }

    this.clampPositionsToView(viewCols, viewRows);
    this.clampTargetToView(viewCols, viewRows);

    // The passable area changed, so the grid needs a full rebuild.
    this.gridDirtyAll = true;
    this.markCellsDirty(this.layers.allCells);

    if (this.pendingSandbox) {
      const shared = this.pendingSandbox;
      this.pendingSandbox = null;
      this.importScene(shared);
    }
  }

  private clampPositionsToView(viewCols: number, viewRows: number): void {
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
  }

  private clampTargetToView(viewCols: number, viewRows: number): void {
    if (this.target && (this.target.ne >= viewCols || this.target.se >= viewRows)) {
      const clamped = { ne: Math.min(this.target.ne, viewCols - 1), se: Math.min(this.target.se, viewRows - 1) };
      this.target = this.nearestFreeCell(clamped);
    }
  }

  reset(): void {
    this.layers.clear();
    this.mobs.length = 0;
    this.obstacles.length = 0;
    this.patrolAnchor = null;
    this.target = null;
    this.disposeCrowd();
    this.gridDirtyAll = true;
    this.markCellsDirty(this.layers.allCells);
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
    if (!this.layers.canFitLabyrinth()) {
      return;
    }

    this.obstacles.length = 0;
    this.patrolAnchor = null;

    this.layers.generateLabyrinth(this.cellsKeptByLabyrinth());
    this.markCellsDirty(this.layers.allCells);
  }

  private cellsKeptByLabyrinth(): Waypoint[] {
    const cells: Waypoint[] = this.target ? [this.target] : [];
    for (const mob of this.mobs) {
      // Every cell the mob's body overlaps, not just its centre — a mob
      // standing near a cell edge must not end up half inside a wall.
      cells.push(...cellsIn(cellsUnderBox(mob.x, mob.y, 2 * MOB_RADIUS)));
      // The spawn point too: a mob returns there after reaching the target.
      const spawn = this.cellAt(mob.spawnX, mob.spawnY);
      if (spawn) {
        cells.push(spawn);
      }
    }
    return cells;
  }

  /** True while a generated labyrinth is active and can be removed. */
  hasLabyrinth(): boolean {
    return this.layers.hasLabyrinth();
  }

  /**
   * Undo the active labyrinth: every cell it walled that is still a wall
   * turns free. Walls painted or scattered since onto cells the labyrinth
   * left free stay. The obstacles removed by `generateLabyrinth()` do not
   * come back.
   */
  removeLabyrinth(): void {
    if (!this.layers.hasLabyrinth()) {
      return;
    }
    this.layers.removeLabyrinth();
    this.markCellsDirty(this.layers.allCells);
  }

  /** Returns false when there is no target yet or the world is empty. */
  scatterWallsAroundTarget(): boolean {
    const target = this.target;
    if (!target || this.layers.cols === 0) {
      return false;
    }
    const mobCells = this.mobs.map(mob => this.cellAt(mob.x, mob.y)).filter(cell => cell !== null);
    const obstacleCells = this.obstacles.flatMap(o =>
      cellsIn(intersect(cellsUnderBox(o.x, o.y, o.size), this.layers.allCells)),
    );
    this.markCellsDirty(this.layers.scatterWalls({ target, mobCells, obstacleCells }));
    return true;
  }

  isCustomized(): boolean {
    return this.layers.isPainted() || this.obstacles.length > 0 || this.target !== null || this.mobs.length > 0;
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
    if (this.layers.cols === 0) {
      this.pendingSandbox = shared;
      return;
    }
    this.importLayout(shared);
    this.dropMobs(() => true);
    const { target } = shared;
    this.target = target && !this.cellBlocked(target.ne, target.se) ? target : null;
    this.markDirty();
    this.restoreImportedMobs(shared);
  }

  private restoreImportedMobs(shared: SharedSandbox): void {
    for (const mob of shared.mobs) {
      this.restoreImportedMob(mob);
    }
  }

  private restoreImportedMob({ x, y, speed }: SharedMob): void {
    const cell = this.cellAt(x * CELL_SIZE, y * CELL_SIZE);
    if (!cell || !this.layers.isInView(cell)) {
      return;
    }
    const spawn = this.nearestFreeCell(cell);
    if (!spawn) {
      return;
    }
    const pxPerSecond = Math.min(MOB_SPEED_MAX, Math.max(MOB_SPEED_MIN, speed * CELL_SIZE));
    const sameCell = spawn.ne === cell.ne && spawn.se === cell.se;
    this.spawnMob(
      sameCell ? x * CELL_SIZE : spawn.ne * CELL_SIZE + CELL_SIZE / 2,
      sameCell ? y * CELL_SIZE : spawn.se * CELL_SIZE + CELL_SIZE / 2,
      pxPerSecond,
      -1,
    );
  }

  exportLayout(): SharedLayout {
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
    return { map: this.layers.exportRows(), obstacles };
  }

  importLayout({ map, obstacles }: SharedLayout): void {
    this.patrolAnchor = null;
    this.layers.importRows(map);
    this.restoreImportedObstacles(obstacles);
    this.gridDirtyAll = true;
    this.markCellsDirty(this.layers.allCells);
  }

  private restoreImportedObstacles(obstacles: SharedLayout['obstacles']): void {
    const inWorld = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < this.layers.viewCols * CELL_SIZE && y < this.layers.viewRows * CELL_SIZE;
    this.obstacles.length = 0;
    for (const { x, y, patrol } of obstacles) {
      const route = patrol && {
        ax: patrol.ax * CELL_SIZE,
        ay: patrol.ay * CELL_SIZE,
        bx: patrol.bx * CELL_SIZE,
        by: patrol.by * CELL_SIZE,
      };
      const positionInWorld = inWorld(x * CELL_SIZE, y * CELL_SIZE);
      const routeInWorld = !route || (inWorld(route.ax, route.ay) && inWorld(route.bx, route.by));
      if (!positionInWorld || !routeInWorld) {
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
    this.layers.setWall(cell, true);
    this.markCellDirty(cell);
  }

  /** Erase a wall cell. Right-click erasing calls this repeatedly. */
  eraseWall(px: number, py: number): void {
    const cell = this.cellAt(px, py);
    if (cell && this.layers.setWall(cell, false)) {
      this.markCellDirty(cell);
    }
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
    if (this.layers.setTerrain(cell, terrainById(id).cost)) {
      this.markCellDirty(cell);
    }
  }

  /** Turn a terrain cell back into free ground. Right-click erasing calls this repeatedly. */
  eraseTerrain(px: number, py: number): void {
    const cell = this.cellAt(px, py);
    if (cell && this.layers.setTerrain(cell, COST_MIN)) {
      this.markCellDirty(cell);
    }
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
  getPatrolAnchor(): Point | null {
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
   * True when a cell is impassable to mobs: outside the world, a painted wall
   * or a cell currently covered by a moving obstacle. Checked against live
   * positions, not the cost layer — that is only re-stamped on the planning
   * tick, and steering must react between ticks.
   */
  protected cellBlocked(ne: number, se: number): boolean {
    if (!this.layers.isInView({ ne, se }) || this.layers.isWall({ ne, se })) {
      return true;
    }
    return this.obstacles.some(o => this.obstacleCoversCell(o, ne, se));
  }

  private obstacleCoversCell(o: MovingObstacle, ne: number, se: number): boolean {
    return rangeContains(cellsUnderBox(o.x, o.y, o.size), ne, se);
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
    return cell !== null && !this.layers.isWall(cell);
  }

  /**
   * True when a moving obstacle can be added at the pixel position: every
   * cell its box covers must be free.
   */
  canPlaceMovingObstacle(px: number, py: number): boolean {
    if (!this.cellAt(px, py)) {
      return false;
    }
    return !cellsIn(intersect(cellsUnderBox(px, py, OBSTACLE_SIZE), this.layers.allCells)).some(({ ne, se }) =>
      this.cellOccupied(ne, se),
    );
  }

  /** Wall cell at the pixel position — the erase candidate of the obstacle mode. */
  wallAt(px: number, py: number): Waypoint | null {
    const cell = this.cellAt(px, py);
    return cell && this.layers.isWall(cell) ? cell : null;
  }

  /**
   * Cell at the pixel position painted with the given terrain — the erase
   * candidate of that terrain's mode. Other terrain is not: painting over it
   * replaces it.
   */
  terrainAt(px: number, py: number, id: TerrainId): Waypoint | null {
    const cell = this.cellAt(px, py);
    return cell && !this.layers.isWall(cell) && this.layers.terrainCostAt(cell) === terrainById(id).cost ? cell : null;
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
    this.directRoutes.clear();
  }

  /**
   * Mark a cell range as changed and invalidate the routes. The range
   * is accumulated across frames and consumed by the planning tick, which
   * rebuilds only the sectors under it.
   */
  private markCellsDirty({ minNe, minSe, maxNe, maxSe }: CellRange): void {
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
    this.directRoutes.clear();
  }

  private markCellDirty({ ne, se }: Waypoint): void {
    this.markCellsDirty({ minNe: ne, maxNe: ne, minSe: se, maxSe: se });
  }

  /** Mark the cells covered by an obstacle's bounding box as dirty. */
  private markObstacleCellsDirty(px: number, py: number, size: number): void {
    const range = intersect(cellsUnderBox(px, py, size), this.layers.allCells);
    if (range.maxNe >= range.minNe && range.maxSe >= range.minSe) {
      this.markCellsDirty(range);
    }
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
    return this.layers.cellAt(px, py);
  }

  /** True when an obstacle-sized box at (px, py) overlaps the target cell. */
  private coversTarget(px: number, py: number): boolean {
    return this.target !== null && rangeContains(cellsUnderBox(px, py, OBSTACLE_SIZE), this.target.ne, this.target.se);
  }

  /** True when a position is blocked for a moving obstacle: wall or target cell. */
  private blockedForObstacle(px: number, py: number): boolean {
    return this.layers.hasWallUnderBox(px, py, OBSTACLE_SIZE) || this.coversTarget(px, py);
  }

  private moveObstacles(dt: number): void {
    const w = this.layers.viewCols * CELL_SIZE;
    const h = this.layers.viewRows * CELL_SIZE;
    const margin = OBSTACLE_SIZE / 2 + 2;

    for (const o of this.obstacles) {
      const prevNe = Math.floor(o.x / CELL_SIZE);
      const prevSe = Math.floor(o.y / CELL_SIZE);
      // A wall painted on top of an obstacle must not trap it: moves out of
      // an already-hit wall are allowed, only fresh entries bounce.
      const stuck = this.layers.hasWallUnderBox(o.x, o.y, OBSTACLE_SIZE);

      if (o.patrol) {
        this.movePatrolObstacle(o, stuck, dt);
      } else {
        this.moveFreeObstacle(o, stuck, dt, { w, h, margin });
      }
      this.markObstacleCellsIfMoved(o, prevNe, prevSe);
    }
  }

  private moveFreeObstacle(
    o: MovingObstacle,
    stuck: boolean,
    dt: number,
    bounds: { w: number; h: number; margin: number },
  ): void {
    this.slideFreeObstacle(o, Math.cos(o.angle) * o.speed * dt, Math.sin(o.angle) * o.speed * dt, stuck);
    this.clampObstacleToBounds(o, bounds);
  }

  /** Slide along both axes, bouncing off blockers on a fresh entry only. */
  private slideFreeObstacle(o: MovingObstacle, stepX: number, stepY: number, stuck: boolean): void {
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
  }

  private clampObstacleToBounds(o: MovingObstacle, bounds: { w: number; h: number; margin: number }): void {
    if (o.x < bounds.margin || o.x > bounds.w - bounds.margin) {
      o.angle = Math.PI - o.angle;
      o.x = Math.min(Math.max(o.x, bounds.margin), bounds.w - bounds.margin);
    }
    if (o.y < bounds.margin || o.y > bounds.h - bounds.margin) {
      o.angle = -o.angle;
      o.y = Math.min(Math.max(o.y, bounds.margin), bounds.h - bounds.margin);
    }
  }

  private markObstacleCellsIfMoved(o: MovingObstacle, prevNe: number, prevSe: number): void {
    const nextNe = Math.floor(o.x / CELL_SIZE);
    const nextSe = Math.floor(o.y / CELL_SIZE);
    if (nextNe === prevNe && nextSe === prevSe) {
      return;
    }
    const reach = Math.ceil(o.size / 2 / CELL_SIZE);
    this.markCellsDirty(
      intersect(this.layers.allCells, {
        minNe: Math.min(prevNe, nextNe) - reach,
        maxNe: Math.max(prevNe, nextNe) + reach,
        minSe: Math.min(prevSe, nextSe) - reach,
        maxSe: Math.max(prevSe, nextSe) + reach,
      }),
    );
  }

  /**
   * Move a patrolling obstacle along its route, at most to the endpoint it
   * is heading for — the remainder of a frame's step carries into the swing
   * back, so the speed stays constant through the turn. Walls block like
   * they do for free-floating obstacles: the slide stops at the blocker and
   * continues (or turns) once it is past.
   */
  private movePatrolObstacle(o: MovingObstacle, stuck: boolean, dt: number): void {
    let remaining = o.speed * dt;
    while (remaining > 0) {
      const step = this.advancePatrolObstacle(o, stuck, remaining);
      if (step.done) {
        break;
      }
      remaining = step.remaining;
    }
  }

  private advancePatrolObstacle(
    o: MovingObstacle,
    stuck: boolean,
    remaining: number,
  ): { remaining: number; done: boolean } {
    const route = o.patrol!;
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
      return { remaining, done: dist < 0.001 };
    }
    const stepX = (dx / dist) * remaining;
    const stepY = (dy / dist) * remaining;
    o.x += stepX;
    if (!stuck && this.blockedForObstacle(o.x, o.y)) {
      o.x -= stepX;
      return { remaining: 0, done: true };
    }
    o.y += stepY;
    if (!stuck && this.blockedForObstacle(o.x, o.y)) {
      o.y -= stepY;
      return { remaining: 0, done: true };
    }
    return { remaining: 0, done: false };
  }

  private plan(nowMs: number): void {
    if (nowMs - this.lastPlanMs < this.crowdSettings.planningInterval) {
      return;
    }
    this.lastPlanMs = nowMs;
    this.rebuildDirtyGrid();
    this.planRoutes();
    this.refreshRoutes();
    this.flowOverlayStale = true;
    this.updateGraphCounters();
    this.traceBudget();
  }

  private rebuildDirtyGrid(): void {
    if (!this.costDirty) {
      return;
    }
    this.costDirty = false;
    this.perf.begin('Grid');
    this.rebuildGrid();
    this.perf.end('Grid');
  }

  private planRoutes(): void {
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
  }

  private traceBudget(): void {
    if (this.mobs.length === 0) {
      this.perf.setCounter('Traces', 0);
      return;
    }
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
    if (this.layers.cols === 0) {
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

    this.rebuildDirtySectors(dirtySectors);
  }

  private rebuildDirtySectors(dirtySectors: Sector[]): void {
    const rect = this.dirtyRectOf(dirtySectors);
    this.restampCells(rect);
    const changes: { ne: number; se: number; cost: number }[] = [];
    for (let se = rect.minSe; se <= rect.maxSe; se++) {
      for (let ne = rect.minNe; ne <= rect.maxNe; ne++) {
        changes.push({ ne, se, cost: this.dynamicCost[ne + se * this.layers.cols]! });
      }
    }
    if (this.crowd) {
      this.crowd.applyTerrain(changes);
    } else {
      this.grid!.updateCosts(changes);
    }
  }

  /** Build the initial grid: full cost copy, portals, portal nodes. */
  private restampAndBuildFullGrid(): void {
    this.restampCells(this.layers.allCells);

    const grid = buildGrid(this.dynamicCost, { width: this.layers.cols, height: this.layers.rows }, SECTOR_SIZE);
    // Replaces the previous grid, which has the same id; routes planned on it
    // are dropped with it.
    this.pathfinder.addGrid(grid);
    this.grid = grid;
    this.rebuildCrowd();
  }

  /**
   * Re-stamp a rectangle of the dynamic cost layer: clear it to the walls and
   * terrain, then stamp every obstacle that intersects it.
   */
  private restampCells(range: CellRange): void {
    const { cols } = this.layers;
    for (const cell of cellsIn(range)) {
      this.dynamicCost[cell.ne + cell.se * cols] = this.layers.groundCostAt(cell);
    }
    for (const o of this.obstacles) {
      for (const { ne, se } of cellsIn(intersect(cellsUnderBox(o.x, o.y, o.size), range))) {
        this.dynamicCost[ne + se * cols] = COST_IMPASSABLE;
      }
    }
  }

  /** Bounding rectangle of the dirty sectors, in cells. */
  private dirtyRectOf(dirtySectors: Sector[]): CellRange {
    let minNe = this.layers.cols;
    let minSe = this.layers.rows;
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
    this.perf.setCounter('Cells', this.layers.cols * this.layers.rows);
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

    const guidance = this.guidance;
    if (guidance && !(guidance instanceof FlowRouteGuidance)) {
      this.traceViaPathGuidance(mob, start, guidance);
      return;
    }
    this.traceViaRoute(mob, start, target);
  }

  private traceViaPathGuidance(mob: Mob, start: Waypoint, guidance: PathGuidance): void {
    const path = mob.agent >= 0 ? guidance.getPath(mob.agent) : null;
    mob.trace = path ? [start, ...path] : [start];
    mob.blocked = this.unreachable(mob);
  }

  private traceViaRoute(mob: Mob, start: Waypoint, target: Waypoint): void {
    const route = mob.route;
    if (!route) {
      const approach = this.straightApproach(mob, start);
      mob.trace = approach ? [start, approach] : [start];
      mob.blocked = this.unreachable(mob);
      return;
    }
    const walked = this.walkRouteTrace(route, start, target);
    mob.trace = walked.trace;
    mob.blocked = walked.reached ? false : this.unreachable(mob);
  }

  private walkRouteTrace(route: FlowRoute, start: Waypoint, target: Waypoint): { trace: Waypoint[]; reached: boolean } {
    const trace: Waypoint[] = [start];
    let current = start;
    const maxSteps = this.layers.cols * this.layers.rows;
    for (let i = 0; i < maxSteps; i++) {
      if (current.ne === target.ne && current.se === target.se) {
        return { trace, reached: true };
      }
      const next = route.next(current.ne, current.se);
      if (!next) {
        break;
      }
      trace.push(next);
      current = next;
    }
    return { trace, reached: false };
  }

  private unreachable(mob: Mob): boolean {
    if (!this.crowdHandling) {
      return true;
    }
    return mob.agent >= 0 && this.crowd?.getState(mob.agent) === 'UNREACHABLE';
  }

  /** Nearest cell a mob in a blocked cell can walk to, by breadth-first search. */
  protected nearestFreeCell(from: Waypoint): Waypoint | null {
    return this.layers.nearestFreeCell(from, ({ ne, se }) => this.cellBlocked(ne, se));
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
    this.stepCrowd(dt);
    this.syncMobPositions(crowd);
    this.refreshRoutes();
    if (this.determinismCheck?.done) {
      this.stopDeterminismCheck();
    }
  }

  private stepCrowd(dt: number): void {
    const crowd = this.crowd!;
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
  }

  private syncMobPositions(crowd: CrowdSimulation): void {
    const p = { x: 0, y: 0 };
    for (const mob of this.mobs) {
      crowd.getPosition(mob.agent, p);
      mob.x = p.x * CELL_SIZE;
      mob.y = p.y * CELL_SIZE;
    }
  }

  private moveMobsAlongRoutes(dt: number): void {
    const target = this.target;
    if (!target) {
      return;
    }
    this.refreshRoutes();
    for (const mob of this.mobs) {
      this.moveMobAlongRoute(mob, target, dt);
    }
  }

  private moveMobAlongRoute(mob: Mob, target: Waypoint, dt: number): void {
    const cell = this.cellAt(mob.x, mob.y);
    if (!cell) {
      return;
    }
    const stuck = this.cellBlocked(cell.ne, cell.se);
    const aim = this.aimPointFor(mob, cell, target, stuck);
    const speed = stuck ? mob.speed : mob.speed * terrainSpeedFactor(this.layers.terrainCostAt(cell));
    const velocity = this.repelMob(mob, this.directionalVelocity(mob, aim, speed));
    this.slideMobAxis(mob, velocity.vx * dt, stuck, 'x');
    this.slideMobAxis(mob, velocity.vy * dt, stuck, 'y');
    const targetPoint = cellCenter(target);
    if (Math.hypot(mob.x - targetPoint.x, mob.y - targetPoint.y) < ARRIVAL_DISTANCE) {
      this.onArrived(mob);
    }
  }

  private aimPointFor(mob: Mob, cell: Waypoint, target: Waypoint, stuck: boolean): Point | null {
    if (cell.ne === target.ne && cell.se === target.se) {
      return cellCenter(target);
    }
    const next = stuck ? this.nearestFreeCell(cell) : (mob.route?.next(cell.ne, cell.se) ?? null);
    return next ? cellCenter(next) : null;
  }

  private directionalVelocity(mob: Mob, aim: Point | null, speed: number): { vx: number; vy: number } {
    const dx = aim ? aim.x - mob.x : 0;
    const dy = aim ? aim.y - mob.y : 0;
    const dist = Math.hypot(dx, dy);
    return dist > 0.001 ? { vx: (dx / dist) * speed, vy: (dy / dist) * speed } : { vx: 0, vy: 0 };
  }

  private repelMob(mob: Mob, velocity: { vx: number; vy: number }): { vx: number; vy: number } {
    let { vx, vy } = velocity;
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
    return { vx, vy };
  }

  private slideMobAxis(mob: Mob, delta: number, stuck: boolean, axis: 'x' | 'y'): void {
    const prev = axis === 'x' ? mob.x : mob.y;
    if (axis === 'x') {
      mob.x += delta;
    } else {
      mob.y += delta;
    }
    if (!stuck && this.cellBlocked(Math.floor(mob.x / CELL_SIZE), Math.floor(mob.y / CELL_SIZE))) {
      if (axis === 'x') {
        mob.x = prev;
      } else {
        mob.y = prev;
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
    const cost = cell ? this.layers.terrainCostAt(cell) : COST_MIN;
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

/** True when a click at (px, py) lands inside the obstacle's bounding box. */
function coversObstacle(o: MovingObstacle, px: number, py: number): boolean {
  const half = o.size / 2;
  return px >= o.x - half && px <= o.x + half && py >= o.y - half && py <= o.y + half;
}
