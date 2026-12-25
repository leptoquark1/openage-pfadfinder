import { COST_MIN, type FlowField, type FlowRoute, Pathfinder, type Waypoint } from '@leptoquark1/openage-pfadfinder';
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
  type ObstacleView,
  patchCrowdSettings,
} from './crowd.js';
import { DeterminismCheck, type DeterminismReport } from './determinism-check.js';
import { CELL_SIZE, cellCenter, clamp, type Point, SECTOR_SIZE } from './geometry.js';
import type { GridSync } from './grid-sync.js';
import type { MapLayers } from './map-layers.js';
import type { ObstacleSystem } from './obstacle-system.js';
import type { PerfMeter } from './perf.js';

export const MOB_SPEED_MIN = 70; // px/s
export const MOB_SPEED_MAX = 160; // px/s
export const MOB_RADIUS = 6;
const REPULSION_STRENGTH = 260;
const ARRIVAL_DISTANCE = MOB_RADIUS + 4;
const DETERMINISM_CHECK_TICKS = 600;

/** A unit steered by the flow fields towards its goal. */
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
  /** Route version the trace was built against; -1 forces a refresh. */
  traceVersion: number;
  route: FlowRoute | null;
  /** True when the library has no route to the target for this mob. */
  blocked: boolean;
  agent: AgentId;
  readonly group: number;
}

export interface MobRules {
  goalOf(mob: Mob): Waypoint | null;
  /** Send a mob back to its spawn point once it arrives; otherwise it stays at its goal. */
  readonly respawnOnArrival: boolean;
}

export interface MobMotionParts {
  readonly layers: MapLayers;
  readonly obstacles: ObstacleSystem;
  readonly gridSync: GridSync;
  readonly perf: PerfMeter;
  readonly rules: MobRules;
}

/** Moves the mobs, either with the crowd simulation or one by one along their flow routes. */
export class MobMotion {
  readonly mobs: Mob[] = [];
  private readonly parts: MobMotionParts;
  /** Bumped whenever anything invalidates the routes. */
  private currentVersion = 0;
  private plannedVersion = -1;
  private crowdHandling = true;
  private settings: CrowdSettings = DEFAULT_CROWD_SETTINGS;
  private crowdParts: Crowd | null = null;
  /** The simulation of `crowdParts`, mirrored into the shadow while a determinism check runs. */
  private crowd: CrowdSimulation | null = null;
  private determinismCheck: DeterminismCheck | null = null;
  private lastDeterminismReport: DeterminismReport | null = null;
  private crowdAccumulator = 0;
  private obstacleViews: ObstacleView[] = [];
  private readonly agentPosition: Vec2 = { x: 0, y: 0 };
  /** Routes per goal and walkable area of a sector. */
  private readonly directRoutes = new Map<Waypoint, Map<number, FlowRoute | null>>();

  constructor(parts: MobMotionParts) {
    this.parts = parts;
  }

  get version(): number {
    return this.currentVersion;
  }

  get crowdInUse(): Crowd | null {
    return this.crowdParts;
  }

  get crowdSettings(): CrowdSettings {
    return this.settings;
  }

  get hasCrowdHandling(): boolean {
    return this.crowdHandling;
  }

  setCrowdHandling(enabled: boolean): void {
    if (enabled === this.crowdHandling) {
      return;
    }
    this.crowdHandling = enabled;
    if (this.parts.gridSync.grid) {
      this.rebuildCrowd();
    }
  }

  setCrowdSettings(patch: CrowdSettingsPatch): void {
    const previous = this.settings;
    this.settings = patchCrowdSettings(previous, patch);
    if (!this.crowdParts) {
      return;
    }
    if (needsNewCrowd(previous, this.settings)) {
      this.rebuildCrowd();
      return;
    }
    applyCrowdSettings(this.crowdParts, this.settings);
    if (this.determinismCheck) {
      applyCrowdSettings(this.determinismCheck.shadow, this.settings);
    }
  }

  invalidateRoutes(): void {
    this.currentVersion++;
    this.directRoutes.clear();
  }

  spawn(x: number, y: number, speed: number, group: number): Mob {
    const mob: Mob = {
      x,
      y,
      spawnX: x,
      spawnY: y,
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

  drop(isDropped: (mob: Mob) => boolean): void {
    const kept: Mob[] = [];
    for (const mob of this.mobs) {
      if (!isDropped(mob)) {
        kept.push(mob);
      } else if (mob.agent >= 0) {
        this.crowd?.removeAgent(mob.agent);
      }
    }
    this.mobs.length = 0;
    this.mobs.push(...kept);
  }

  clear(): void {
    this.mobs.length = 0;
    this.disposeCrowd();
  }

  clampToView(): void {
    const { viewCols, viewRows } = this.parts.layers;
    for (const mob of this.mobs) {
      mob.x = clamp(mob.x, CELL_SIZE / 2, viewCols * CELL_SIZE - CELL_SIZE / 2);
      mob.y = clamp(mob.y, CELL_SIZE / 2, viewRows * CELL_SIZE - CELL_SIZE / 2);
    }
  }

  sendToGoal(mob: Mob): void {
    if (mob.agent >= 0) {
      this.crowd?.setGoal(mob.agent, this.parts.rules.goalOf(mob));
    }
  }

  private respawn(mob: Mob): void {
    if (this.crowd) {
      this.crowd.teleport(mob.agent, { x: mob.spawnX / CELL_SIZE, y: mob.spawnY / CELL_SIZE });
      this.sendToGoal(mob);
      this.syncPosition(mob, this.crowd);
    } else {
      const spawn = this.parts.layers.cellAt(mob.spawnX, mob.spawnY);
      const free = spawn && this.parts.obstacles.nearestFreeCell(spawn);
      const position = free && free !== spawn ? cellCenter(free) : { x: mob.spawnX, y: mob.spawnY };
      mob.x = position.x;
      mob.y = position.y;
    }
    mob.trace = [];
    mob.traceVersion = -1;
  }

  /** Brings a changed grid in: a new grid needs a new crowd, a crowd in use has to learn about new costs. */
  syncGrid(): void {
    const { gridSync } = this.parts;
    if (gridSync.needsBuild) {
      gridSync.build();
      this.rebuildCrowd();
    } else if (this.crowd) {
      this.crowd.applyTerrain(gridSync.takeChanges());
    } else {
      gridSync.grid?.updateCosts(gridSync.takeChanges());
    }
  }

  /** Routes fetched since the last invalidation may stem from the grid before the sync, so they are dropped too. */
  plan(): void {
    if (this.plannedVersion !== this.currentVersion) {
      this.plannedVersion = this.currentVersion;
      this.directRoutes.clear();
      if (this.crowd) {
        this.parts.perf.begin('Flow');
        this.crowd.plan();
        this.parts.perf.end('Flow');
      }
    }
    this.refreshRoutes();
  }

  step(dt: number, timeScale: number): void {
    if (!this.crowdHandling) {
      this.moveAlongRoutes(dt);
    } else if (this.crowd) {
      this.stepCrowd(this.crowd, dt, timeScale);
      for (const mob of this.mobs) {
        this.syncPosition(mob, this.crowd);
      }
      this.refreshRoutes();
      if (this.determinismCheck?.done) {
        this.stopDeterminismCheck();
      }
    }
  }

  startDeterminismCheck(ticks = DETERMINISM_CHECK_TICKS): boolean {
    if (!this.crowdParts) {
      return false;
    }
    this.stopDeterminismCheck();
    const pathfinder = new Pathfinder();
    const grid = this.parts.gridSync.copyGrid();
    pathfinder.addGrid(grid);
    const { simulation } = this.crowdParts;
    const shadow = createCrowd(
      pathfinder,
      grid.getId(),
      this.settings,
      () => this.obstacleViews,
      simulation.snapshot(),
    );
    this.determinismCheck = new DeterminismCheck(simulation, shadow, ticks);
    this.crowd = this.determinismCheck.crowd;
    return true;
  }

  determinismReport(): DeterminismReport | null {
    return this.determinismCheck?.report() ?? this.lastDeterminismReport;
  }

  hasArrived(mob: Mob): boolean {
    return this.crowd !== null && mob.agent >= 0 && this.crowd.hasArrived(mob.agent);
  }

  stateOf(mob: Mob): string | null {
    return this.crowd && mob.agent >= 0 ? this.crowd.getState(mob.agent) : null;
  }

  anchorsOf(mob: Mob): { readonly target: Vec2 | null; readonly home: Vec2 } | null {
    const crowd = this.crowd;
    if (!crowd || mob.agent < 0) {
      return null;
    }
    const toPx = (p: Vec2) => ({ x: p.x * CELL_SIZE, y: p.y * CELL_SIZE });
    const hasGoal = crowd.agents.hasGoal(crowd.agents.indexOf(mob.agent));
    return { target: hasGoal ? toPx(crowd.getTarget(mob.agent)) : null, home: toPx(crowd.getHome(mob.agent)) };
  }

  isUnreachable(mob: Mob): boolean {
    return !this.crowdHandling || this.stateOf(mob) === 'UNREACHABLE';
  }

  /** The planned path of a mob; undefined while the mobs follow flow routes. */
  pathOf(mob: Mob): readonly Waypoint[] | null | undefined {
    const guidance = this.crowdParts?.guidance;
    if (!guidance || guidance instanceof FlowRouteGuidance) {
      return undefined;
    }
    return mob.agent >= 0 ? guidance.getPath(mob.agent) : null;
  }

  /** The cell a mob without a route heads for in a straight line. */
  straightApproachOf(mob: Mob): Waypoint | null {
    if (!this.crowd || this.stateOf(mob) !== 'MOVING') {
      return null;
    }
    const target = this.crowd.getTarget(mob.agent);
    return { ne: Math.floor(target.x), se: Math.floor(target.y) };
  }

  private rebuildCrowd(): void {
    const previous = this.crowd;
    const states = this.mobs.map(mob =>
      previous && mob.agent >= 0
        ? { velocity: previous.getVelocity(mob.agent), arrived: previous.hasArrived(mob.agent) }
        : undefined,
    );
    this.disposeCrowd();
    this.directRoutes.clear();
    this.plannedVersion = -1;
    for (const mob of this.mobs) {
      mob.traceVersion = -1;
    }
    if (!this.crowdHandling) {
      return;
    }
    const { pathfinder, grid } = this.parts.gridSync;
    this.crowdParts = createCrowd(pathfinder, grid!.getId(), this.settings, () => this.obstacleViews);
    this.crowd = this.crowdParts.simulation;
    for (const [i, mob] of this.mobs.entries()) {
      this.addAgent(mob, states[i]);
    }
  }

  private disposeCrowd(): void {
    this.stopDeterminismCheck();
    this.crowd?.dispose();
    this.crowd = null;
    this.crowdParts = null;
    this.crowdAccumulator = 0;
    for (const mob of this.mobs) {
      mob.agent = -1;
      mob.route = null;
    }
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

  private addAgent(mob: Mob, state?: { readonly velocity: Vec2; readonly arrived: boolean }): void {
    if (!this.crowd) {
      mob.agent = -1;
      return;
    }
    const goal = this.parts.rules.goalOf(mob);
    mob.agent = this.crowd.addAgent({
      position: { x: mob.x / CELL_SIZE, y: mob.y / CELL_SIZE },
      radius: MOB_RADIUS / CELL_SIZE,
      maxSpeed: mob.speed / CELL_SIZE,
      group: Math.max(0, mob.group),
      ...(state && { velocity: state.velocity }),
      ...(goal && { goal, arrived: state?.arrived ?? false }),
    });
    this.plannedVersion = -1;
  }

  private stepCrowd(crowd: CrowdSimulation, dt: number, timeScale: number): void {
    const maxSteps = MAX_CROWD_STEPS * Math.max(1, Math.ceil(timeScale));
    this.crowdAccumulator = Math.min(this.crowdAccumulator + dt, CROWD_TIMESTEP * maxSteps);
    this.obstacleViews = this.parts.obstacles.viewsInCells();
    while (this.crowdAccumulator >= CROWD_TIMESTEP) {
      this.crowdAccumulator -= CROWD_TIMESTEP;
      for (const mob of this.mobs) {
        crowd.setMaxSpeed(mob.agent, this.agentSpeed(crowd, mob));
      }
      crowd.step();
      this.determinismCheck?.afterStep();
      for (const mob of this.mobs) {
        if (this.parts.rules.respawnOnArrival && crowd.hasArrived(mob.agent)) {
          this.respawn(mob);
        }
      }
    }
  }

  private agentSpeed(crowd: CrowdSimulation, mob: Mob): number {
    const position = crowd.getPosition(mob.agent, this.agentPosition);
    const cell = this.parts.layers.cellAt(position.x * CELL_SIZE, position.y * CELL_SIZE);
    const cost = cell ? this.parts.layers.terrainCostAt(cell) : COST_MIN;
    return (mob.speed * terrainSpeedFactor(cost)) / CELL_SIZE;
  }

  private syncPosition(mob: Mob, crowd: CrowdSimulation): void {
    const position = crowd.getPosition(mob.agent, this.agentPosition);
    mob.x = position.x * CELL_SIZE;
    mob.y = position.y * CELL_SIZE;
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
    this.parts.perf.setCounter('Fields', fields.size);
  }

  private guidedRoute(mob: Mob): FlowRoute | null {
    const guidance: FlowRouteGuidance | PathGuidance | undefined = this.crowdParts?.guidance;
    return mob.agent >= 0 && guidance instanceof FlowRouteGuidance ? guidance.getRoute(mob.agent) : null;
  }

  /** Mobs in the same walkable area of a sector share the route to a goal. */
  private directRoute(mob: Mob): FlowRoute | null {
    const { layers, gridSync, rules } = this.parts;
    const { grid, pathfinder } = gridSync;
    const target = rules.goalOf(mob);
    const cell = layers.cellAt(mob.x, mob.y);
    const sector = cell && grid?.getSectorAt(cell.ne, cell.se);
    if (!grid || !sector || !target) {
      return null;
    }
    const { localNe, localSe } = grid.globalToLocal(cell.ne, cell.se);
    const area = sector.getAreas()[localNe + localSe * SECTOR_SIZE]!;
    if (area === 0) {
      return null;
    }
    let routes = this.directRoutes.get(target);
    if (!routes) {
      routes = new Map();
      this.directRoutes.set(target, routes);
    }
    const key = sector.getId() * (SECTOR_SIZE * SECTOR_SIZE + 1) + area;
    let route = routes.get(key);
    if (route === undefined) {
      route = pathfinder.getFlowRoute({ gridId: grid.getId(), start: cell, target });
      routes.set(key, route);
    }
    return route;
  }

  private moveAlongRoutes(dt: number): void {
    this.refreshRoutes();
    for (const mob of this.mobs) {
      const goal = this.parts.rules.goalOf(mob);
      if (goal) {
        this.moveAlongRoute(mob, goal, dt);
      }
    }
  }

  private moveAlongRoute(mob: Mob, goal: Waypoint, dt: number): void {
    const { layers, obstacles, rules } = this.parts;
    const cell = layers.cellAt(mob.x, mob.y);
    if (!cell) {
      return;
    }
    const stuck = obstacles.isCellBlocked(cell);
    const speed = stuck ? mob.speed : mob.speed * terrainSpeedFactor(layers.terrainCostAt(cell));
    const aim = this.aimPoint(mob, cell, goal, stuck);
    const heading = aim ? velocityTowards(mob, aim, speed) : { x: 0, y: 0 };
    const velocity = this.repelledVelocity(mob, heading);
    this.slide(mob, 'x', velocity.x * dt, stuck);
    this.slide(mob, 'y', velocity.y * dt, stuck);
    const goalPoint = cellCenter(goal);
    if (rules.respawnOnArrival && Math.hypot(mob.x - goalPoint.x, mob.y - goalPoint.y) < ARRIVAL_DISTANCE) {
      this.respawn(mob);
    }
  }

  private aimPoint(mob: Mob, cell: Waypoint, goal: Waypoint, stuck: boolean): Point | null {
    if (cell.ne === goal.ne && cell.se === goal.se) {
      return cellCenter(goal);
    }
    const next = stuck ? this.parts.obstacles.nearestFreeCell(cell) : mob.route?.next(cell.ne, cell.se);
    return next ? cellCenter(next) : null;
  }

  private repelledVelocity(mob: Mob, { x, y }: Point): Point {
    const velocity = { x, y };
    for (const o of this.parts.obstacles.list) {
      const dx = mob.x - o.x;
      const dy = mob.y - o.y;
      const distance = Math.hypot(dx, dy);
      const minDistance = o.size / 2 + MOB_RADIUS + 8;
      if (distance < minDistance && distance > 0.001) {
        const push = ((minDistance - distance) / minDistance) * REPULSION_STRENGTH;
        velocity.x += (dx / distance) * push;
        velocity.y += (dy / distance) * push;
      }
    }
    return velocity;
  }

  private slide(mob: Mob, axis: 'x' | 'y', delta: number, stuck: boolean): void {
    const previous = mob[axis];
    mob[axis] += delta;
    const cell = { ne: Math.floor(mob.x / CELL_SIZE), se: Math.floor(mob.y / CELL_SIZE) };
    if (!stuck && this.parts.obstacles.isCellBlocked(cell)) {
      mob[axis] = previous;
    }
  }
}

function velocityTowards(from: Point, to: Point, speed: number): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  return distance > 0.001 ? { x: (dx / distance) * speed, y: (dy / distance) * speed } : { x: 0, y: 0 };
}

/**
 * Share of its speed a mob keeps on a cell of the given cost: one cell of
 * cost `c` takes `c` times as long to cross as free ground, so the cheapest
 * route the library plans is also the fastest one to walk.
 */
export function terrainSpeedFactor(cost: number): number {
  return COST_MIN / Math.max(cost, COST_MIN);
}
