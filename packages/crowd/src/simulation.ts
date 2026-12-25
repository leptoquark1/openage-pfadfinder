import type { CostField, Grid, GridId, Pathfinder, Sector, SectorId, TileDelta } from '@leptoquark1/openage-pfadfinder';
import { AgentStore, stateCode } from './agents.js';
import { OverlapResolver } from './collision/overlap.js';
import { moveWithWalls, resolveWalls } from './collision/walls.js';
import type { CongestionModel, CostChange } from './congestion/types.js';
import type {
  AgentView,
  CrowdContext,
  DensityFieldView,
  NavigationView,
  NeighborList,
  NeighborQuery,
} from './context.js';
import { FlowRouteGuidance } from './guidance/flow-route.js';
import type { CrowdLifecycle } from './lifecycle.js';
import { type GuidanceProvider, GuidanceStatus, Invalidation } from './guidance/types.js';
import { GridNavigation } from './navigation.js';
import { NeighborBuffer, SpatialHash } from './spatial-hash.js';
import { SideRule } from './steering/side-rule.js';
import { SocialForceSolver } from './solvers/social-force.js';
import type { VelocitySolver } from './solvers/types.js';
import { HoldPosition } from './arrival/hold-position.js';
import type { ArrivalAction, ArrivalBehavior } from './arrival/types.js';
import { CellCenterTargets } from './targets/cell-center.js';
import type { TargetAssigner, TargetRequest } from './targets/types.js';
import type { PreferredVelocityModifier } from './steering/types.js';
import { type AgentId, type AgentParams, AgentState } from './types.js';
import { cellCost, integer, nonNegative, positive } from './options.js';
import { componentFingerprint, SnapshotError, SnapshotReader, SnapshotWriter } from './snapshot.js';
import { nativeMath, strictMath } from './strict-math.js';
import type { Vec2 } from './vec2.js';

export interface CrowdOptions {
  /** Fixed simulation timestep in seconds, e.g. 1/20. Every `step()` advances exactly this. */
  readonly timestep: number;
  /** Global guidance; default `new FlowRouteGuidance(pathfinder, gridId)`. */
  readonly guidance?: GuidanceProvider;
  /** Applied to the preferred velocity, in order; default `[new SideRule()]`. */
  readonly preferredModifiers?: readonly PreferredVelocityModifier[];
  /** Chooses the velocity from the preferred one; default `new SocialForceSolver()`. */
  readonly solver?: VelocitySolver;
  /** Chooses the point within the goal each agent heads for; default `new CellCenterTargets()`. */
  readonly targets?: TargetAssigner;
  /** Preferred velocity of agents at rest (`ARRIVED`, `IDLE`, `YIELDING`); default `new HoldPosition()`. */
  readonly arrival?: ArrivalBehavior;
  /** Positional overlap resolution; default `new OverlapResolver()`, `null` to turn it off. */
  readonly overlap?: OverlapResolver | null;
  /** Congestion feedback into the costs; off by default, e.g. `new DensityCostModel()`. */
  readonly congestion?: CongestionModel | null;
  /** Neighbors are looked for within this distance (cells). Default 4. */
  readonly neighborRadius?: number;
  /** At most this many nearest neighbors per agent. Default 10. */
  readonly maxNeighbors?: number;
  /**
   * Bucket size of the neighbor grid (cells); grows to the largest body
   * diameter. Small buckets keep dense crowds cheap. Default 2.
   */
  readonly hashCellSize?: number;
  /** An agent arrives when its center is this close to its target (cells). Default 0.5. */
  readonly arrivalRadius?: number;
  /**
   * An agent also arrives when its body is within this gap of an arrived
   * agent of its group with the same goal, so a crowd does not push for one
   * cell. 0 turns it off. Default 0.2.
   */
  readonly arrivalChainGap?: number;
  /**
   * An agent counts as stuck when it moved less than this (cells) ...
   * Default 0.5. For slow agents the distance shrinks to a quarter of what
   * they could cover at top speed in `stuckTime`, so walking slowly (e.g.
   * through costly terrain) is not mistaken for being stuck; an agent with
   * top speed 0 never counts as stuck.
   */
  readonly stuckDistance?: number;
  /** ... within this time (seconds). Default 2. */
  readonly stuckTime?: number;
  readonly math?: 'native' | 'strict';
}

/** The options of `CrowdSimulation` that `configure()` changes while it runs. */
export type CrowdTuning = Pick<
  CrowdOptions,
  'neighborRadius' | 'maxNeighbors' | 'arrivalRadius' | 'arrivalChainGap' | 'stuckDistance' | 'stuckTime'
>;

/**
 * A crowd on one grid of a pathfinder, advanced in fixed timesteps.
 *
 * Per tick: pending targets are assigned, congestion observes and commits, the guidance prepares its
 * routes, the modifiers and the solver prepare, then for every agent
 * (ascending id, all from the state at the start of the tick): preferred
 * velocity → modifiers (side rule) → velocity solver (by default the goal
 * force plus steering forces) → speed clamp. Then all agents move against
 * the walls, overlaps are resolved and states updated.
 *
 * Deterministic for identical inputs, timestep and call order. With
 * `math: 'strict'` also bit-identical across JavaScript engines; with
 * `'native'` only on the same engine.
 *
 * Lengths are in cells, times in seconds; cell (ne, se) covers
 * `[ne, ne + 1) × [se, se + 1)`.
 */
export class CrowdSimulation {
  readonly timestep: number;
  private readonly grid: Grid;
  private readonly nav: GridNavigation;
  private readonly store = new AgentStore();
  private readonly guidance: GuidanceProvider;
  private readonly modifiers: readonly PreferredVelocityModifier[];
  private readonly solver: VelocitySolver;
  private readonly targets: TargetAssigner;
  private readonly arrival: ArrivalBehavior;
  private readonly overlap: OverlapResolver | null;
  private readonly congestion: CongestionModel | null;
  private neighborRadius = 4;
  private maxNeighbors = 10;
  private arrivalRadius = 0.5;
  private chainGap = 0.2;
  private stuckDistance = 0.5;
  private stuckTime = 2;

  private hash: SpatialHash;
  private hashCellSize: number;
  private hashDirty = true;
  private readonly neighbors = new NeighborBuffer();
  private readonly ctx: MutableContext;
  private tickCount = 0;
  private disposed = false;

  private nvx = new Float64Array(16);
  private nvy = new Float64Array(16);
  private status = new Uint8Array(16);
  private readonly pref: Vec2 = { x: 0, y: 0 };
  private readonly pos: Vec2 = { x: 0, y: 0 };
  private readonly vel: Vec2 = { x: 0, y: 0 };
  private readonly found: number[] = [];

  constructor(pathfinder: Pathfinder, gridId: GridId, options: CrowdOptions) {
    const grid = pathfinder.getGrid(gridId);
    if (!grid) {
      throw new RangeError(`no grid ${gridId} in the pathfinder`);
    }
    assertTiming(options);
    this.configure(options);
    const hashCellSize = positive('hashCellSize', options.hashCellSize ?? 2);
    this.timestep = options.timestep;
    this.grid = grid;
    this.nav = new GridNavigation(grid);
    this.guidance = options.guidance ?? new FlowRouteGuidance(pathfinder, gridId);
    this.modifiers = options.preferredModifiers ?? [new SideRule()];
    this.solver = options.solver ?? new SocialForceSolver();
    this.targets = options.targets ?? new CellCenterTargets();
    this.arrival = options.arrival ?? new HoldPosition();
    this.overlap = options.overlap === undefined ? new OverlapResolver() : options.overlap;
    this.congestion = options.congestion ?? null;

    this.hashCellSize = hashCellSize;
    this.hash = new SpatialHash(this.nav.width, this.nav.height, this.hashCellSize);
    this.congestion?.attach(grid, this.nav, this.timestep);
    this.ctx = {
      tick: 0,
      dt: this.timestep,
      agents: this.store,
      neighbors: this.hash,
      navigation: this.nav,
      density: this.congestion?.field,
      math: options.math === 'strict' ? strictMath : nativeMath,
    };
  }

  /**
   * Change the simulation's own options while it runs; omitted ones keep
   * their value, an invalid one throws and changes nothing. `timestep`,
   * `math`, `hashCellSize` and the components need a new simulation.
   */
  configure(options: CrowdTuning): void {
    const neighborRadius = positive('neighborRadius', options.neighborRadius ?? this.neighborRadius);
    const maxNeighbors = integer('maxNeighbors', positive('maxNeighbors', options.maxNeighbors ?? this.maxNeighbors));
    const arrivalRadius = nonNegative('arrivalRadius', options.arrivalRadius ?? this.arrivalRadius);
    const arrivalChainGap = nonNegative('arrivalChainGap', options.arrivalChainGap ?? this.chainGap);
    const stuckDistance = nonNegative('stuckDistance', options.stuckDistance ?? this.stuckDistance);
    const stuckTime = positive('stuckTime', options.stuckTime ?? this.stuckTime);
    this.neighborRadius = neighborRadius;
    this.maxNeighbors = maxNeighbors;
    this.arrivalRadius = arrivalRadius;
    this.chainGap = arrivalChainGap;
    this.stuckDistance = stuckDistance;
    this.stuckTime = stuckTime;
  }

  /** Current options of `configure()`. */
  get options(): Required<CrowdTuning> {
    return {
      neighborRadius: this.neighborRadius,
      maxNeighbors: this.maxNeighbors,
      arrivalRadius: this.arrivalRadius,
      arrivalChainGap: this.chainGap,
      stuckDistance: this.stuckDistance,
      stuckTime: this.stuckTime,
    };
  }

  /** Ticks run so far. */
  get tick(): number {
    return this.tickCount;
  }

  /** Number of agents. */
  get agentCount(): number {
    this.store.compact();
    return this.store.count;
  }

  /** The map as the simulation sees it. */
  get navigation(): NavigationView {
    return this.nav;
  }

  /** Read-only view of the agents by dense index (ascending id); see `AgentView`. */
  get agents(): AgentView {
    this.store.compact();
    return this.store;
  }

  /** Density of the congestion model, if it has one. */
  get density(): DensityFieldView | undefined {
    return this.congestion?.field;
  }

  /**
   * Add an agent. A position inside a wall (or outside the map) is moved to
   * the nearest free cell. Returns its id; ids are never reused.
   */
  addAgent(params: AgentParams): AgentId {
    this.assertUsable();
    assertBody(params);
    if (params.goal) {
      assertGoal(params.goal);
      if (params.target) {
        this.assertTarget(params.target);
      }
    }
    const { radius, maxSpeed } = params;
    const maxAccel = params.maxAccel ?? Infinity;
    const group = params.group ?? 0;
    this.pos.x = params.position.x;
    this.pos.y = params.position.y;
    resolveWalls(this.nav, this.pos, null, radius);
    const id = this.store.add(this.pos.x, this.pos.y, radius, maxSpeed, maxAccel, group);
    if (params.velocity) {
      const i = this.store.indexOf(id);
      this.store.pvx[i] = params.velocity.x;
      this.store.pvy[i] = params.velocity.y;
    }
    this.growHashCells(radius * 2);
    this.hashDirty = true;
    if (params.goal) {
      this.setGoal(id, params.goal, params.target);
      if (params.arrived) {
        this.store.stateCode[this.store.indexOf(id)] = stateCode(AgentState.ARRIVED);
      }
    }
    return id;
  }

  private growHashCells(bodyDiameter: number): void {
    if (bodyDiameter > this.hashCellSize) {
      this.hashCellSize = bodyDiameter;
      this.hash = new SpatialHash(this.nav.width, this.nav.height, this.hashCellSize);
      this.ctx.neighbors = this.hash;
    }
  }

  /** Remove an agent; false if it does not exist. */
  removeAgent(id: AgentId): boolean {
    this.assertUsable();
    if (!this.store.remove(id)) {
      return false;
    }
    this.releaseComponents(id);
    this.hashDirty = true;
    return true;
  }

  /**
   * Give an agent a goal cell, or none (`null` → `IDLE`). The agent heads
   * for `target`, a point on a passable cell, when given; otherwise the
   * target assigner chooses one at the start of the next `step()` or
   * `plan()`, together with every other agent that got the same goal.
   */
  setGoal(id: AgentId, goal: TileDelta | null, target?: Readonly<Vec2>): void {
    const i = this.indexOf(id);
    if (goal) {
      assertGoal(goal);
      if (target) {
        this.assertTarget(target);
      }
    }
    const store = this.store;
    this.releaseComponents(id);
    store.refX[i] = store.px[i]!;
    store.refY[i] = store.py[i]!;
    store.stall[i] = 0;
    store.tgtPending[i] = 0;
    if (!goal) {
      store.goalSet[i] = 0;
      store.stateCode[i] = stateCode(AgentState.IDLE);
      store.settle(i);
      return;
    }
    store.goalSet[i] = 1;
    store.goalX[i] = goal.ne;
    store.goalY[i] = goal.se;
    store.tgtX[i] = target ? target.x : goal.ne + 0.5;
    store.tgtY[i] = target ? target.y : goal.se + 0.5;
    store.tgtPending[i] = target ? 0 : 1;
    store.stateCode[i] = stateCode(AgentState.MOVING);
  }

  /** The point an agent heads for within its goal: a copy, into `out` when given. */
  getTarget(id: AgentId, out: Vec2 = { x: 0, y: 0 }): Vec2 {
    const i = this.indexOf(id);
    out.x = this.store.tgtX[i]!;
    out.y = this.store.tgtY[i]!;
    return out;
  }

  /**
   * Change an agent's top speed, e.g. by the terrain it stands on. Takes
   * effect on the next tick.
   */
  setMaxSpeed(id: AgentId, maxSpeed: number): void {
    nonNegative('maxSpeed', maxSpeed);
    this.store.speed[this.indexOf(id)] = maxSpeed;
  }

  /**
   * Move an agent instantly; like `addAgent`, out of walls. Keeps its
   * velocity and goal; the guidance plans again from the new position.
   */
  teleport(id: AgentId, position: Readonly<Vec2>): void {
    const i = this.indexOf(id);
    assertFinite(position);
    this.guidance.release(id);
    this.pos.x = position.x;
    this.pos.y = position.y;
    resolveWalls(this.nav, this.pos, null, this.store.rad[i]!);
    this.store.px[i] = this.pos.x;
    this.store.py[i] = this.pos.y;
    this.store.refX[i] = this.pos.x;
    this.store.refY[i] = this.pos.y;
    this.store.stall[i] = 0;
    this.store.settle(i);
    this.hashDirty = true;
  }

  /** Position of an agent: a copy, into `out` when given. */
  getPosition(id: AgentId, out: Vec2 = { x: 0, y: 0 }): Vec2 {
    const i = this.indexOf(id);
    out.x = this.store.px[i]!;
    out.y = this.store.py[i]!;
    return out;
  }

  /** Velocity of an agent (cells/s): a copy, into `out` when given. */
  getVelocity(id: AgentId, out: Vec2 = { x: 0, y: 0 }): Vec2 {
    const i = this.indexOf(id);
    out.x = this.store.pvx[i]!;
    out.y = this.store.pvy[i]!;
    return out;
  }

  getState(id: AgentId): AgentState {
    return this.store.state(this.indexOf(id));
  }

  /** True when the agent reached its goal: `ARRIVED`, or `YIELDING` with a goal. */
  hasArrived(id: AgentId): boolean {
    const i = this.indexOf(id);
    const state = this.store.state(i);
    return state === AgentState.ARRIVED || (state === AgentState.YIELDING && this.store.goalSet[i] === 1);
  }

  /** Where an agent returns to after stepping aside: a copy, into `out` when given. */
  getHome(id: AgentId, out: Vec2 = { x: 0, y: 0 }): Vec2 {
    const i = this.indexOf(id);
    out.x = this.store.homeXs[i]!;
    out.y = this.store.homeYs[i]!;
    return out;
  }

  hasAgent(id: AgentId): boolean {
    return this.store.indexOf(id) >= 0;
  }

  /** Every other agent whose center lies within `radius` of the agent's center, ascending id. */
  forEachNeighbor(id: AgentId, radius: number, cb: (neighbor: AgentId, distance: number) => void): void {
    const i = this.indexOf(id);
    this.ensureHash();
    const store = this.store;
    const x = store.px[i]!;
    const y = store.py[i]!;
    const ids: AgentId[] = [];
    const distances: number[] = [];
    for (const j of this.hash.within(x, y, radius, this.found)) {
      if (j !== i) {
        ids.push(store.ids[j]!);
        const dx = store.px[j]! - x;
        const dy = store.py[j]! - y;
        distances.push(Math.sqrt(dx * dx + dy * dy));
      }
    }
    for (let k = 0; k < ids.length; k++) {
      cb(ids[k]!, distances[k]!);
    }
  }

  /**
   * Change terrain costs, instead of `Grid.updateCosts()` while a congestion
   * model holds surcharges (it keeps base and surcharge apart). Routes
   * through sectors whose costs changed are replanned at once (changes to
   * the cost a cell already has are ignored); agents now inside a wall are
   * pushed out on the next tick. Throws a `RangeError` before any change
   * when a coordinate is not an integer or a cost is not an integer from 0
   * to 255.
   */
  applyTerrain(changes: readonly CostChange[]): void {
    this.assertUsable();
    for (const { ne, se, cost } of changes) {
      integer('ne', ne);
      integer('se', se);
      cellCost('cost', cost);
    }
    const costsBefore = changes.map(({ ne, se }) => this.nav.cost(ne, se));
    let touched: ReadonlySet<SectorId>;
    if (this.congestion?.applyTerrain) {
      touched = this.congestion.applyTerrain(changes);
    } else {
      const before = new Map<Sector, number>();
      for (const { ne, se } of changes) {
        const sector = this.nav.sectorObjectAt(ne, se);
        if (sector && !before.has(sector)) {
          before.set(sector, sector.getCostField().getVersion());
        }
      }
      this.grid.updateCosts(changes);
      const ids = new Set<SectorId>();
      for (const [sector, version] of before) {
        if (sector.getCostField().getVersion() !== version) {
          ids.add(sector.getId());
        }
      }
      touched = ids;
    }
    this.guidance.invalidate(touched, Invalidation.UNSAFE);
    this.reassignTargetsNear(changes.filter(({ ne, se }, k) => this.nav.cost(ne, se) !== costsBefore[k]));
  }

  private reassignTargetsNear(changes: readonly CostChange[]): void {
    const store = this.store;
    store.compact();
    const changedCells = new Set(changes.map(({ ne, se }) => ne + se * this.nav.width));
    for (let i = 0; i < store.count; i++) {
      if (store.goalSet[i] && !store.tgtPending[i] && this.isTargetNear(i, changedCells)) {
        store.tgtPending[i] = 1;
      }
    }
  }

  private isTargetNear(i: number, cells: ReadonlySet<number>): boolean {
    const ne = Math.floor(this.store.tgtX[i]!);
    const se = Math.floor(this.store.tgtY[i]!);
    for (let dSe = -1; dSe <= 1; dSe++) {
      for (let dNe = -1; dNe <= 1; dNe++) {
        if (cells.has(ne + dNe + (se + dSe) * this.nav.width)) {
          return true;
        }
      }
    }
    return false;
  }

  private assignPendingTargets(): void {
    const store = this.store;
    this.targets.prepare?.(this.ctx);
    const batches: number[][] = [];
    const batchByKey = new Map<string, number[]>();
    for (let i = 0; i < store.count; i++) {
      if (!store.tgtPending[i]) {
        continue;
      }
      const key = `${store.grp[i]},${store.goalX[i]},${store.goalY[i]}`;
      let batch = batchByKey.get(key);
      if (!batch) {
        batch = [];
        batchByKey.set(key, batch);
        batches.push(batch);
      }
      batch.push(i);
    }
    for (const agents of batches) {
      const first = agents[0]!;
      const request: TargetRequest = {
        group: store.grp[first]!,
        goalNe: store.goalX[first]!,
        goalSe: store.goalY[first]!,
        agents,
        targetX: new Float64Array(agents.length),
        targetY: new Float64Array(agents.length),
      };
      this.targets.assign(this.ctx, request);
      agents.forEach((i, k) => {
        store.tgtX[i] = request.targetX[k]!;
        store.tgtY[i] = request.targetY[k]!;
        store.tgtPending[i] = 0;
      });
    }
  }

  /**
   * Plan without moving: let the guidance find routes for every agent with
   * a goal, e.g. right after goals or terrain changed, so routes are ready
   * (to draw, or to report `UNREACHABLE`) before the next `step()`. Counts as
   * a planning round of its own for the guidance's budget. Positions,
   * velocities and the tick stay as they are.
   */
  plan(): void {
    this.assertUsable();
    const store = this.store;
    store.compact();
    this.ensureHash();
    this.assignPendingTargets();
    this.guidance.prepare(this.ctx);
    const unreachable = stateCode(AgentState.UNREACHABLE);
    for (let i = 0; i < store.count; i++) {
      if (!this.isGuided(i)) {
        continue;
      }
      const status = this.guidance.preferredVelocity(this.ctx, i, this.pref);
      if (status === GuidanceStatus.UNREACHABLE) {
        store.stateCode[i] = unreachable;
      } else if (store.stateCode[i] === unreachable) {
        store.stateCode[i] = stateCode(AgentState.MOVING);
      }
    }
  }

  /** Advance the simulation by one `timestep`. */
  step(): void {
    this.assertUsable();
    const store = this.store;
    store.compact();
    this.tickCount++;
    this.ctx.tick = this.tickCount;
    const n = store.count;
    this.ensureScratch(n);
    this.ensureHash();
    this.assignPendingTargets();
    this.updateCongestion();
    this.guidance.prepare(this.ctx);
    for (const component of [...this.modifiers, this.solver, this.arrival]) {
      component.prepare?.(this.ctx);
    }
    for (let i = 0; i < n; i++) {
      this.chooseVelocity(i);
    }
    for (let i = 0; i < n; i++) {
      this.move(i);
    }
    this.overlap?.resolve(store, this.hash, this.nav);
    this.hash.build(store);
    this.hashDirty = false;
    this.updateStates(this.timestep);
  }

  private updateCongestion(): void {
    if (this.congestion) {
      this.congestion.observe(this.ctx);
      const { stale, unsafe } = this.congestion.commit(this.ctx);
      this.guidance.invalidate(stale, Invalidation.STALE);
      this.guidance.invalidate(unsafe, Invalidation.UNSAFE);
    }
  }

  private chooseVelocity(i: number): void {
    const neighbors = this.hash.nearest(i, this.neighborRadius, this.maxNeighbors, this.neighbors);
    const pref = this.pref;
    pref.x = 0;
    pref.y = 0;
    this.status[i] = this.preferVelocity(i, neighbors, pref);
    for (const modifier of this.modifiers) {
      modifier.apply(this.ctx, i, neighbors, pref);
    }
    this.solver.solve(this.ctx, i, neighbors, pref, this.vel);
    const { x, y } = this.vel;
    const speed = Math.sqrt(x * x + y * y);
    const max = this.store.speed[i]!;
    const limit = speed > max ? max / speed : 1;
    this.nvx[i] = x * limit;
    this.nvy[i] = y * limit;
  }

  private preferVelocity(i: number, neighbors: NeighborList, out: Vec2): number {
    if (!this.isGuided(i)) {
      return ARRIVAL_STATUS[this.arrival.preferredVelocity(this.ctx, i, neighbors, out)];
    }
    const status = this.guidance.preferredVelocity(this.ctx, i, out);
    return status === GuidanceStatus.UNREACHABLE ? STATUS_UNREACHABLE : STATUS_OK;
  }

  private move(i: number): void {
    const { store, pos, vel, timestep: dt } = this;
    pos.x = store.px[i]!;
    pos.y = store.py[i]!;
    vel.x = this.nvx[i]!;
    vel.y = this.nvy[i]!;
    moveWithWalls(this.nav, pos, vel, store.rad[i]!, vel.x * dt, vel.y * dt);
    store.px[i] = pos.x;
    store.py[i] = pos.y;
    store.pvx[i] = vel.x;
    store.pvy[i] = vel.y;
  }

  snapshot(): Uint8Array {
    this.assertUsable();
    const guidance = this.guidance;
    const congestion = this.congestion;
    if (!guidance.saveState || !guidance.loadState) {
      throw new SnapshotError('the guidance cannot save its state');
    }
    if (congestion && (!congestion.saveState || !congestion.loadState)) {
      throw new SnapshotError('the congestion model cannot save its state');
    }
    const writer = new SnapshotWriter();
    writer.string(this.configurationFingerprint());
    writer.numbers([this.nav.width, this.nav.height, this.nav.sectorSize]);
    writer.number(this.tickCount);
    writer.number(this.hashCellSize);
    this.store.saveState(writer);
    congestion?.saveState?.(writer);
    writer.number(this.gridCostHash());
    guidance.saveState(writer);
    for (const component of this.components()) {
      component.saveState?.(writer);
    }
    return writer.finish();
  }

  static restore(pathfinder: Pathfinder, gridId: GridId, options: CrowdOptions, snapshot: Uint8Array): CrowdSimulation {
    const simulation = new CrowdSimulation(pathfinder, gridId, options);
    const sectorCostsBeforeRestore = simulation.captureSectorCosts();
    try {
      simulation.loadSnapshot(snapshot);
    } catch (error) {
      simulation.dispose();
      restoreSectorCosts(simulation.grid, sectorCostsBeforeRestore);
      throw error;
    }
    return simulation;
  }

  private captureSectorCosts(): SectorCosts[] {
    return this.grid.getSectors().map(sector => {
      const costField = sector.getCostField();
      return { id: sector.getId(), costField, version: costField.getVersion(), costs: costField.getCosts().slice() };
    });
  }

  private loadSnapshot(snapshot: Uint8Array): void {
    const guidance = this.guidance;
    const congestion = this.congestion;
    if (!guidance.loadState) {
      throw new SnapshotError('the guidance cannot load a state');
    }
    if (congestion && !congestion.loadState) {
      throw new SnapshotError('the congestion model cannot load a state');
    }
    const reader = new SnapshotReader(snapshot);
    reader.expect('configuration', this.configurationFingerprint(), reader.string());
    const [width, height, sectorSize] = reader.numbers();
    reader.expect('map width', this.nav.width, width!);
    reader.expect('map height', this.nav.height, height!);
    reader.expect('sector size', this.nav.sectorSize, sectorSize!);
    this.tickCount = reader.number();
    this.ctx.tick = this.tickCount;
    this.hashCellSize = positive('hashCellSize', reader.number());
    this.hash = new SpatialHash(this.nav.width, this.nav.height, this.hashCellSize);
    this.ctx.neighbors = this.hash;
    this.store.loadState(reader);
    congestion?.loadState?.(reader);
    reader.expect('terrain', this.gridCostHash(), reader.number());
    guidance.loadState(reader);
    for (const component of this.components()) {
      component.loadState?.(reader);
    }
    reader.assertEnd();
    this.hashDirty = true;
  }

  private configurationFingerprint(): string {
    return JSON.stringify({
      timestep: this.timestep,
      math: this.ctx.math === strictMath ? 'strict' : 'native',
      neighborRadius: this.neighborRadius,
      maxNeighbors: this.maxNeighbors,
      arrivalRadius: this.arrivalRadius,
      arrivalChainGap: this.chainGap,
      stuckDistance: this.stuckDistance,
      stuckTime: this.stuckTime,
      guidance: componentFingerprint(this.guidance),
      preferredModifiers: this.modifiers.map(componentFingerprint),
      solver: componentFingerprint(this.solver),
      targets: componentFingerprint(this.targets),
      arrival: componentFingerprint(this.arrival),
      overlap: componentFingerprint(this.overlap),
      congestion: componentFingerprint(this.congestion),
      portalCosts: this.grid.getPortalCosts() === 'terrain' ? 'terrain' : undefined,
    });
  }

  private gridCostHash(): number {
    let h = 0x811c9dc5;
    for (let se = 0; se < this.nav.height; se++) {
      for (let ne = 0; ne < this.nav.width; ne++) {
        h = Math.imul(h ^ this.nav.cost(ne, se), 0x01000193);
      }
    }
    return h >>> 0;
  }

  /**
   * FNV-1a hash over ids, positions, velocities and states: equal states
   * hash equal, for regression tests and replay checks.
   */
  stateHash(): number {
    const store = this.store;
    store.compact();
    let h = 0x811c9dc5;
    const mix = (word: number) => {
      for (let b = 0; b < 4; b++) {
        h ^= (word >>> (b * 8)) & 0xff;
        h = Math.imul(h, 0x01000193);
      }
    };
    for (let i = 0; i < store.count; i++) {
      for (const v of [store.ids[i]!, store.px[i]!, store.py[i]!, store.pvx[i]!, store.pvy[i]!]) {
        FLOAT64_BITS.setFloat64(0, v, true);
        mix(FLOAT64_BITS.getUint32(0, true));
        mix(FLOAT64_BITS.getUint32(4, true));
      }
      mix(store.stateCode[i]!);
    }
    return h >>> 0;
  }

  /**
   * Remove every agent, the routes kept for them and the congestion
   * surcharges (restoring the base costs). The simulation cannot be used
   * afterwards.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.congestion?.dispose();
    this.guidance.dispose();
    for (const component of this.components()) {
      component.dispose?.();
    }
    this.store.clear();
    this.hash.build(this.store);
  }

  private isGuided(i: number): boolean {
    return this.store.goalSet[i] === 1 && !this.isResting(i);
  }

  private isResting(i: number): boolean {
    const state = this.store.stateCode[i];
    return state === ARRIVED_CODE || state === YIELDING_CODE;
  }

  private sharesGoal(i: number, j: number): boolean {
    const { goalSet, grp, goalX, goalY } = this.store;
    return goalSet[j] === 1 && grp[j] === grp[i] && goalX[j] === goalX[i] && goalY[j] === goalY[i];
  }

  private updateStates(dt: number): void {
    const store = this.store;
    for (let i = 0; i < store.count; i++) {
      if (!this.isGuided(i)) {
        this.updateRestingState(i, store.goalSet[i] ? ARRIVED_CODE : IDLE_CODE);
        continue;
      }
      if (this.reachesTarget(i) || this.touchesArrived(i)) {
        store.stateCode[i] = ARRIVED_CODE;
        store.settle(i);
      } else if (this.status[i] === STATUS_UNREACHABLE) {
        store.stateCode[i] = stateCode(AgentState.UNREACHABLE);
        this.restartStallTimer(i);
      } else {
        this.updateStallTimer(i, dt);
        store.stateCode[i] = stateCode(store.stall[i]! >= this.stuckTime ? AgentState.STUCK : AgentState.MOVING);
      }
    }
  }

  private reachesTarget(i: number): boolean {
    const store = this.store;
    const gx = store.tgtX[i]! - store.px[i]!;
    const gy = store.tgtY[i]! - store.py[i]!;
    return gx * gx + gy * gy <= this.arrivalRadius * this.arrivalRadius;
  }

  private updateStallTimer(i: number, dt: number): void {
    const store = this.store;
    const mx = store.px[i]! - store.refX[i]!;
    const my = store.py[i]! - store.refY[i]!;
    const limit = Math.min(this.stuckDistance, STUCK_PROGRESS * store.speed[i]! * this.stuckTime);
    if (mx * mx + my * my >= limit * limit) {
      this.restartStallTimer(i);
    } else {
      store.stall[i]! += dt;
    }
  }

  private restartStallTimer(i: number): void {
    const store = this.store;
    store.refX[i] = store.px[i]!;
    store.refY[i] = store.py[i]!;
    store.stall[i] = 0;
  }

  private updateRestingState(i: number, rest: number): void {
    const store = this.store;
    const action = this.status[i];
    if (action === STATUS_YIELD) {
      store.stateCode[i] = YIELDING_CODE;
      return;
    }
    if (action === STATUS_SETTLE) {
      store.settle(i);
    }
    store.stateCode[i] = rest;
  }

  private touchesArrived(i: number): boolean {
    if (this.chainGap <= 0) {
      return false;
    }
    const store = this.store;
    const ri = store.rad[i]!;
    const reach = ri + store.maxRadius + this.chainGap;
    const n = this.hash.gather(store.px[i]!, store.py[i]!, reach);
    const cand = this.hash.candidates();
    for (let c = 0; c < n; c++) {
      const j = cand[c]!;
      if (j === i || !this.isResting(j) || !this.sharesGoal(i, j)) {
        continue;
      }
      const limit = ri + store.rad[j]! + this.chainGap;
      const dx = store.px[j]! - store.px[i]!;
      const dy = store.py[j]! - store.py[i]!;
      if (dx * dx + dy * dy <= limit * limit) {
        return true;
      }
    }
    return false;
  }

  private components(): readonly CrowdLifecycle[] {
    return [this.targets, ...this.modifiers, this.solver, this.arrival];
  }

  private releaseComponents(agent: AgentId): void {
    this.guidance.release(agent);
    for (const component of this.components()) {
      component.release?.(agent);
    }
  }

  private ensureHash(): void {
    this.store.compact();
    if (this.hashDirty) {
      this.hash.build(this.store);
      this.hashDirty = false;
    }
  }

  private ensureScratch(n: number): void {
    if (this.nvx.length < n) {
      this.nvx = new Float64Array(n * 2);
      this.nvy = new Float64Array(n * 2);
      this.status = new Uint8Array(n * 2);
    }
  }

  private assertTarget(target: Readonly<Vec2>): void {
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) {
      throw new RangeError(`target must be finite, got (${target.x}, ${target.y})`);
    }
    if (this.nav.isBlocked(Math.floor(target.x), Math.floor(target.y))) {
      throw new RangeError(`target (${target.x}, ${target.y}) must lie on a passable cell of the map`);
    }
  }

  private indexOf(id: AgentId): number {
    this.assertUsable();
    this.store.compact();
    const i = this.store.indexOf(id);
    if (i < 0) {
      throw new RangeError(`no agent ${id}`);
    }
    return i;
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw new Error('the crowd simulation was disposed');
    }
  }
}

interface MutableContext extends CrowdContext {
  tick: number;
  neighbors: NeighborQuery;
}

const STATUS_OK = 1;
const STATUS_UNREACHABLE = 2;
const STATUS_HOLD = 3;
const STATUS_YIELD = 4;
const STATUS_SETTLE = 5;
const ARRIVAL_STATUS: Readonly<Record<ArrivalAction, number>> = {
  hold: STATUS_HOLD,
  yield: STATUS_YIELD,
  settle: STATUS_SETTLE,
};
const IDLE_CODE = stateCode(AgentState.IDLE);
const ARRIVED_CODE = stateCode(AgentState.ARRIVED);
const YIELDING_CODE = stateCode(AgentState.YIELDING);

const FLOAT64_BITS = new DataView(new ArrayBuffer(8));

interface SectorCosts {
  readonly id: SectorId;
  readonly costField: CostField;
  readonly version: number;
  readonly costs: Uint8Array;
}

function restoreSectorCosts(grid: Grid, sectorCosts: readonly SectorCosts[]): void {
  for (const { id, costField, version, costs } of sectorCosts) {
    if (costField.getVersion() !== version) {
      costField.setCosts(costs);
      grid.refreshPortalCosts([id]);
    }
  }
}

const STUCK_PROGRESS = 0.25;

function assertTiming({ timestep, math }: CrowdOptions): void {
  positive('timestep', timestep);
  if (math !== undefined && math !== 'native' && math !== 'strict') {
    throw new RangeError(`math must be 'native' or 'strict', got ${math}`);
  }
}

function assertBody(params: AgentParams): void {
  const maxAccel = params.maxAccel ?? Infinity;
  const group = params.group ?? 0;
  positive('radius', params.radius);
  nonNegative('maxSpeed', params.maxSpeed);
  if (!(maxAccel > 0)) {
    throw new RangeError(`maxAccel must be positive, got ${maxAccel}`);
  }
  if (!Number.isSafeInteger(group) || group < 0) {
    throw new RangeError(`group must be a non-negative integer, got ${group}`);
  }
  assertFinite(params.position);
  if (params.velocity) {
    assertFinite(params.velocity);
  }
}

function assertGoal(goal: TileDelta): void {
  if (!Number.isSafeInteger(goal.ne) || !Number.isSafeInteger(goal.se)) {
    throw new RangeError(`goal must be integer cell coordinates, got (${goal.ne}, ${goal.se})`);
  }
}

function assertFinite(p: Readonly<Vec2>): void {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
    throw new RangeError(`position must be finite, got (${p.x}, ${p.y})`);
  }
}
