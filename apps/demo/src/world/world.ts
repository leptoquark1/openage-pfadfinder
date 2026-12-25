import { COST_MIN, type FlowRoute, type Grid, type SectorId, type Waypoint } from '@leptoquark1/openage-pfadfinder';
import type { Crowd, CrowdSettings, CrowdSettingsPatch } from './crowd.js';
import type { DeterminismReport } from './determinism-check.js';
import { CELL_SIZE, type CellRange, cellsIn, cellsUnderBox, type Point } from './geometry.js';
import { GridSync } from './grid-sync.js';
import { MapLayers } from './map-layers.js';
import { type Mob, MOB_RADIUS, MOB_SPEED_MAX, MOB_SPEED_MIN, MobMotion, type MobRules } from './mob-motion.js';
import { type MovingObstacle, ObstacleSystem } from './obstacle-system.js';
import { PerfMeter } from './perf.js';
import { RouteOverlay } from './route-overlay.js';
import type { SharedLayout } from './share.js';
import { type TerrainId, terrainById } from './terrain.js';

export { CELL_SIZE, SECTOR_SIZE } from './geometry.js';
export type { MovingObstacle, PatrolRoute } from './obstacle-system.js';
export { OBSTACLE_SIZE } from './obstacle-system.js';
export type { Mob } from './mob-motion.js';
export { MOB_RADIUS, MOB_SPEED_MAX, MOB_SPEED_MIN, terrainSpeedFactor } from './mob-motion.js';
export { SCATTER_RADIUS } from './scatter.js';

export interface WorldStats {
  readonly mobs: number;
  readonly obstacles: number;
  readonly blocked: number;
  readonly hasTarget: boolean;
}

export class World {
  private readonly layers = new MapLayers();
  private target: Waypoint | null = null;
  private readonly obstacles = new ObstacleSystem(
    this.layers,
    ({ ne, se }) => this.target?.ne === ne && this.target.se === se,
    range => this.markCellsDirty(range),
  );
  private readonly gridSync = new GridSync(this.layers, this.obstacles);

  private lastPlanMs = 0;
  /** Pulse phase for the target ring, advanced by `step()`. */
  private elapsedMs = 0;

  /** Phase timings behind the performance panel. */
  private readonly perf = new PerfMeter();

  private readonly motion: MobMotion;
  private readonly overlay: RouteOverlay;

  constructor(rules: Partial<MobRules> = {}) {
    const mobRules = { goalOf: () => this.target, respawnOnArrival: true, ...rules };
    const { layers, obstacles, gridSync, perf } = this;
    this.motion = new MobMotion({ layers, obstacles, gridSync, perf, rules: mobRules });
    this.overlay = new RouteOverlay(layers, this.motion, perf, mobRules.goalOf);
  }

  private get mobs(): readonly Mob[] {
    return this.motion.mobs;
  }

  getGrid(): Grid | null {
    return this.gridSync.grid;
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
    return this.obstacles.list;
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
    return this.overlay.flowCells();
  }

  /** The distinct routes the mobs currently follow. */
  getActiveRoutes(): readonly FlowRoute[] {
    return this.overlay.activeRoutes();
  }

  getElapsedMs(): number {
    return this.elapsedMs;
  }

  /** Timing collector — the render loop feeds it too, the panel reads it. */
  getPerf(): PerfMeter {
    return this.perf;
  }

  getCrowdParts(): Crowd | null {
    return this.motion.crowdInUse;
  }

  getCrowdSettings(): CrowdSettings {
    return this.motion.crowdSettings;
  }

  hasCrowdHandling(): boolean {
    return this.motion.hasCrowdHandling;
  }

  setCrowdHandling(enabled: boolean): void {
    this.motion.setCrowdHandling(enabled);
  }

  setCrowdSettings(patch: CrowdSettingsPatch): void {
    this.motion.setCrowdSettings(patch);
  }

  startDeterminismCheck(ticks?: number): boolean {
    return this.motion.startDeterminismCheck(ticks);
  }

  getDeterminismReport(): DeterminismReport | null {
    return this.motion.determinismReport();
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
      obstacles: this.layers.wallCount + this.obstacles.list.length,
      blocked,
      hasTarget: this.target !== null,
    };
  }

  get viewCols(): number {
    return this.layers.viewCols;
  }

  get viewRows(): number {
    return this.layers.viewRows;
  }

  /**
   * Fit the world to a viewport measured in cells. The grid is rounded up to
   * whole sectors; cells past the viewport stay impassable.
   */
  resize(viewCols: number, viewRows: number): void {
    if (viewCols === this.viewCols && viewRows === this.viewRows) {
      return;
    }
    this.layers.resize(viewCols, viewRows);
    this.motion.clampToView();
    this.obstacles.clampToView();
    this.clampTargetToView(viewCols, viewRows);

    // The passable area changed, so the grid needs a full rebuild.
    this.gridSync.requestBuild();
    this.markCellsDirty(this.layers.allCells);
  }

  private clampTargetToView(viewCols: number, viewRows: number): void {
    if (this.target && (this.target.ne >= viewCols || this.target.se >= viewRows)) {
      const clamped = { ne: Math.min(this.target.ne, viewCols - 1), se: Math.min(this.target.se, viewRows - 1) };
      this.target = this.nearestFreeCell(clamped);
    }
  }

  reset(): void {
    this.layers.clear();
    this.obstacles.clear();
    this.target = null;
    this.motion.clear();
    this.gridSync.requestBuild();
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

    this.obstacles.clear();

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
    const obstacleCells = this.obstacles.cellsCoveredWithin(this.layers.allCells);
    this.markCellsDirty(this.layers.scatterWalls({ target, mobCells, obstacleCells }));
    return true;
  }

  isEmpty(): boolean {
    return !this.layers.isPainted() && !this.obstacles.list.length && !this.target && !this.mobs.length;
  }

  exportLayout(): SharedLayout {
    return { map: this.layers.exportRows(), obstacles: this.obstacles.export() };
  }

  importLayout({ map, obstacles }: SharedLayout): void {
    this.layers.importRows(map);
    this.obstacles.import(obstacles);
    this.gridSync.requestBuild();
    this.markCellsDirty(this.layers.allCells);
  }

  /** Place the target at a pixel position. Only free cells are valid. Returns true when placed. */
  setTargetAt(px: number, py: number): boolean {
    if (!this.canPlaceTarget(px, py)) {
      return false;
    }
    this.setTarget(this.cellAt(px, py));
    return true;
  }

  setTarget(target: Waypoint | null): void {
    this.target = target;
    this.motion.invalidateRoutes();
    for (const mob of this.mobs) {
      this.sendToTarget(mob);
    }
  }

  /** Spawn a mob at a pixel position. Only free cells are valid. */
  addMob(px: number, py: number): void {
    if (!this.canPlaceMob(px, py)) {
      return;
    }
    this.spawnMob(px, py, MOB_SPEED_MIN + Math.random() * (MOB_SPEED_MAX - MOB_SPEED_MIN), -1);
  }

  spawnMob(px: number, py: number, speed: number, group: number): Mob {
    return this.motion.spawn(px, py, speed, group);
  }

  dropMobs(isDropped: (mob: Mob) => boolean): void {
    this.motion.drop(isDropped);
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
    this.obstacles.add(px, py);
  }

  /** First endpoint of the patrol route being placed, null once complete or cancelled. */
  getPatrolAnchor(): Point | null {
    return this.obstacles.patrolAnchor;
  }

  /**
   * First click of the patrol placement: anchors endpoint A. The second
   * click (`addPatrolObstacle`) sets endpoint B and spawns the obstacle.
   */
  beginPatrolObstacle(px: number, py: number): void {
    this.obstacles.beginPatrol(px, py);
  }

  /**
   * Second click of the patrol placement: sets endpoint B and spawns an
   * obstacle pendling between A and B. Without an anchor it begins the
   * route instead. Returns true when the obstacle was spawned.
   */
  addPatrolObstacle(px: number, py: number): boolean {
    return this.obstacles.completePatrol(px, py);
  }

  /** Abandon a half-placed patrol route (mode switch, pointer leaving the canvas). */
  cancelPatrolAnchor(): void {
    this.obstacles.cancelPatrol();
  }

  /**
   * True when a patrol endpoint can sit at the pixel position: the click
   * must be inside the world and the endpoint's obstacle-sized box must not
   * cover a wall, the target or another obstacle.
   */
  canPlacePatrolObstacle(px: number, py: number): boolean {
    return this.obstacles.canPlacePatrol(px, py);
  }

  /** Remove the moving obstacle covering the position, if any. */
  removeMovingObstacle(px: number, py: number): void {
    this.obstacles.removeAt(px, py);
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
  private cellOccupied({ ne, se }: Waypoint): boolean {
    return (
      this.cellBlocked({ ne, se }) ||
      (this.target?.ne === ne && this.target.se === se) ||
      this.mobs.some(m => Math.floor(m.x / CELL_SIZE) === ne && Math.floor(m.y / CELL_SIZE) === se)
    );
  }

  private isFreeAt(px: number, py: number): boolean {
    const cell = this.cellAt(px, py);
    return cell !== null && !this.cellOccupied(cell);
  }

  /** True when a cell is impassable to mobs, based on the live obstacle positions. */
  cellBlocked(cell: Waypoint): boolean {
    return this.obstacles.isCellBlocked(cell);
  }

  canPlaceTarget(px: number, py: number): boolean {
    return this.isFreeAt(px, py);
  }

  canPlaceMob(px: number, py: number): boolean {
    return this.isFreeAt(px, py);
  }

  canPlaceWall(px: number, py: number): boolean {
    return this.isFreeAt(px, py);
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
    return this.obstacles.canPlace(px, py, cell => this.cellOccupied(cell));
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
    return this.obstacles.at(px, py);
  }

  /** Mob covering the pixel position, if any. */
  mobAt(px: number, py: number): Mob | null {
    return this.mobs.find(m => Math.hypot(m.x - px, m.y - py) <= MOB_RADIUS) ?? null;
  }

  /**
   * Advance the simulation. Movement runs every frame; grid rebuild and
   * route refresh run on the slower planning tick. A time scale of 0 pauses
   * the movement.
   */
  step(dtMs: number, nowMs: number, timeScale = 1): void {
    const dt = (Math.min(dtMs, 50) / 1000) * timeScale;
    this.elapsedMs += dtMs;

    this.perf.begin('Obstacles');
    this.obstacles.move(dt);
    this.perf.end('Obstacles');

    this.plan(nowMs);

    this.perf.begin('Mobs');
    this.motion.step(dt, timeScale);
    this.perf.end('Mobs');
  }

  /** Mark a cell range as changed and invalidate the routes. The next planning tick rebuilds the sectors under it. */
  private markCellsDirty(range: CellRange): void {
    this.gridSync.markDirty(range);
    this.motion.invalidateRoutes();
  }

  private markCellDirty({ ne, se }: Waypoint): void {
    this.markCellsDirty({ minNe: ne, maxNe: ne, minSe: se, maxSe: se });
  }

  cellAt(px: number, py: number): Waypoint | null {
    return this.layers.cellAt(px, py);
  }

  isInView(cell: Waypoint): boolean {
    return this.layers.isInView(cell);
  }

  private plan(nowMs: number): void {
    if (nowMs - this.lastPlanMs < this.motion.crowdSettings.planningInterval) {
      return;
    }
    this.lastPlanMs = nowMs;
    this.syncGrid();
    this.motion.plan();
    this.updateGraphCounters();
    this.overlay.refresh();
  }

  private syncGrid(): void {
    if (!this.gridSync.needsBuild && !this.gridSync.hasChanges) {
      return;
    }
    this.perf.begin('Grid');
    this.motion.syncGrid();
    this.perf.end('Grid');
  }

  /** Size of the structures the planning tick works on, for the perf panel. */
  private updateGraphCounters(): void {
    const sectors = this.gridSync.grid?.getSectors() ?? [];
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

  /** Nearest cell a mob in a blocked cell can walk to, by breadth-first search. */
  nearestFreeCell(from: Waypoint): Waypoint | null {
    return this.obstacles.nearestFreeCell(from);
  }

  goalsChanged(): void {
    this.motion.invalidateRoutes();
  }

  hasArrived(mob: Mob): boolean {
    return this.motion.hasArrived(mob);
  }

  agentAnchors(mob: Mob): { readonly target: Point | null; readonly home: Point } | null {
    return this.motion.anchorsOf(mob);
  }

  agentState(mob: Mob): string | null {
    return this.motion.stateOf(mob);
  }

  sendToTarget(mob: Mob): void {
    this.motion.sendToGoal(mob);
  }
}
