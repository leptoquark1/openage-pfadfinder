import {
  type CostField,
  FlowField,
  FlowRoute,
  type FlowStep,
  type Grid,
  type GridId,
  type Pathfinder,
  type SectorId,
  type TileDelta,
  xyToIndex,
} from '@leptoquark1/openage-pfadfinder';
import { isSweepClear } from '../collision/walls.js';
import type { CrowdContext, NavigationView } from '../context.js';
import { integer, nonNegative, positive } from '../options.js';
import { SnapshotError, type SnapshotReader, type SnapshotWriter } from '../snapshot.js';
import type { AgentId } from '../types.js';
import type { Vec2 } from '../vec2.js';
import { aimAt, isOwnTarget, withinDistance } from './aim.js';
import { type GuidanceProvider, GuidanceStatus, Invalidation } from './types.js';

export interface FlowRouteGuidanceOptions {
  /** Routes planned per tick at most; replanning `UNSAFE` routes does not count. Default 8. */
  readonly maxPlansPerTick?: number;
  /**
   * Cells followed ahead along the flow to aim at the furthest one in
   * straight sight (an integer, at least 1). The flow fields of transit
   * sectors lead to their exit portal cell by cell, as a staircase along the
   * sector borders; looking far ahead lets agents cut across it. Default 24.
   */
  readonly lookahead?: number;
  /** Agents slow down linearly within this distance of their target (cells). Default 1.5. */
  readonly slowRadius?: number;
  /** Ticks before an unreachable goal is tried again (any cost change retries at once). Default 20. */
  readonly retryInterval?: number;
  /** Routes no agent used for this many ticks are dropped. Default 200. */
  readonly routeTtl?: number;
}

const FLOW_DELTAS: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

const FRESH = 0;
const STALE = 1;
const UNSAFE = 2;

interface RouteRecord {
  readonly route: FlowRoute;
  readonly costFields: readonly CostField[];
  readonly sectorIds: readonly SectorId[];
  readonly versions: readonly number[];
  status: number;
  lastUsed: number;
  readonly aimsByRadius: Map<number, Map<number, number>>;
}

interface AgentGuide {
  key: number;
  route: RouteRecord | null;
  unreachableTick: number;
  unreachableEpoch: number;
}

/**
 * Guidance along the pathfinder's flow fields (`Pathfinder.getFlowRoute()`).
 *
 * Agents of one group with the same goal share routes: an agent first tries
 * the routes already planned for its (group, goal), and only plans a new one
 * from its own cell when none of them reaches it. Planning is budgeted per
 * tick; agents over budget wait a tick.
 *
 * Staleness is tracked per route by the versions of the cost fields it was
 * planned on. A changed version is `STALE` when the sector was invalidated as
 * `STALE` at exactly that version (a congestion surcharge, passability
 * unchanged); anything else — an `UNSAFE` invalidation or a change nobody
 * announced — makes the route `UNSAFE`. A `STALE` invalidation stands for
 * exactly one write: when the version moved further since the previous
 * invalidation, the writes in between count as unannounced. Stale routes stay in use until the
 * budget replans them; unsafe ones are dropped and their agents replan at
 * once, outside the budget.
 *
 * The preferred velocity aims at the furthest cell up to `lookahead` cells
 * along the flow that is in straight sight (at least the next one), and
 * slows down near the agent's target. An agent whose target differs from
 * the goal cell center heads straight for it once it is within `lookahead`
 * cells and in straight sight, so agents with different targets still
 * share the routes of their (group, goal).
 *
 * Straight sight means the agent's body, swept from its actual position,
 * keeps its radius of clearance from every blocked cell it passes (see
 * `isSweepClear`). Each cell caches the aim seen from its center; an agent
 * whose body would catch a corner on the way there looks again from where
 * it stands. Where the flow leads straight to the goal but the body would
 * catch a corner, the agent follows the flow direction of its cell instead.
 */
export class FlowRouteGuidance implements GuidanceProvider {
  private readonly pathfinder: Pathfinder;
  private readonly gridId: GridId;
  private readonly grid: Grid;
  private maxPlansPerTick = 8;
  private lookahead = 24;
  private slowRadius = 1.5;
  private retryInterval = 20;
  private routeTtl = 200;

  private readonly routes = new Map<number, RouteRecord[]>();
  private readonly guides = new Map<AgentId, AgentGuide>();
  private readonly groupSlots = new Map<number, number>();
  private readonly staleAt = new Map<SectorId, number>();
  private readonly unsafeAt = new Map<SectorId, number>();
  private epoch = 0;
  private budget = 0;
  private tick = 0;
  private plans = 0;

  constructor(pathfinder: Pathfinder, gridId: GridId, options: FlowRouteGuidanceOptions = {}) {
    const grid = pathfinder.getGrid(gridId);
    if (!grid) {
      throw new RangeError(`no grid ${gridId} in the pathfinder`);
    }
    this.pathfinder = pathfinder;
    this.gridId = gridId;
    this.grid = grid;
    this.configure(options);
  }

  /** Change options while the simulation runs; omitted ones keep their value. */
  configure(options: FlowRouteGuidanceOptions): void {
    const maxPlansPerTick = integer(
      'maxPlansPerTick',
      positive('maxPlansPerTick', options.maxPlansPerTick ?? this.maxPlansPerTick),
    );
    const lookahead = integer('lookahead', positive('lookahead', options.lookahead ?? this.lookahead));
    const slowRadius = nonNegative('slowRadius', options.slowRadius ?? this.slowRadius);
    const retryInterval = nonNegative('retryInterval', options.retryInterval ?? this.retryInterval);
    const routeTtl = positive('routeTtl', options.routeTtl ?? this.routeTtl);
    if (lookahead !== this.lookahead) {
      for (const list of this.routes.values()) {
        for (const rec of list) {
          rec.aimsByRadius.clear();
        }
      }
    }
    this.maxPlansPerTick = maxPlansPerTick;
    this.lookahead = lookahead;
    this.slowRadius = slowRadius;
    this.retryInterval = retryInterval;
    this.routeTtl = routeTtl;
  }

  /** Current options. */
  get options(): Required<FlowRouteGuidanceOptions> {
    return {
      maxPlansPerTick: this.maxPlansPerTick,
      lookahead: this.lookahead,
      slowRadius: this.slowRadius,
      retryInterval: this.retryInterval,
      routeTtl: this.routeTtl,
    };
  }

  /** Routes planned so far (for tests and statistics). */
  getPlanCount(): number {
    return this.plans;
  }

  /**
   * The route an agent followed on its last tick, e.g. to draw it; null
   * before its first plan, while it waits for one, or without a route.
   * Read-only: the fields are the pathfinder's shared cache.
   */
  getRoute(agent: AgentId): FlowRoute | null {
    return this.guides.get(agent)?.route?.route ?? null;
  }

  /** Routes currently kept. */
  getRouteCount(): number {
    let n = 0;
    for (const list of this.routes.values()) {
      n += list.length;
    }
    return n;
  }

  prepare(ctx: CrowdContext): void {
    this.tick = ctx.tick;
    this.budget = this.maxPlansPerTick;
    for (const [key, list] of this.routes) {
      let w = 0;
      for (const rec of list) {
        rec.status = this.statusOf(rec);
        if (rec.status !== UNSAFE && this.tick - rec.lastUsed <= this.routeTtl) {
          list[w++] = rec;
        } else {
          rec.status = UNSAFE;
        }
      }
      list.length = w;
      if (w === 0) {
        this.routes.delete(key);
      }
    }
  }

  preferredVelocity(ctx: CrowdContext, i: number, out: Vec2): GuidanceStatus {
    out.x = 0;
    out.y = 0;
    const agents = ctx.agents;
    const nav = ctx.navigation;
    const goalNe = agents.goalNe(i);
    const goalSe = agents.goalSe(i);
    const key = this.keyOf(agents.group(i), goalNe, goalSe, nav.width, nav.height);
    const id = agents.id(i);
    let guide = this.guides.get(id);
    if (!guide || guide.key !== key) {
      guide = { key, route: null, unreachableTick: -1, unreachableEpoch: -1 };
      this.guides.set(id, guide);
    }

    const x = agents.x(i);
    const y = agents.y(i);
    const ne = Math.floor(x);
    const se = Math.floor(y);
    const maxSpeed = agents.maxSpeed(i);
    const radius = agents.radius(i);

    const targetX = agents.targetX(i);
    const targetY = agents.targetY(i);

    if (goalNe < 0 || goalSe < 0 || goalNe >= nav.width || goalSe >= nav.height || nav.isBlocked(goalNe, goalSe)) {
      return GuidanceStatus.UNREACHABLE;
    }
    if (
      isOwnTarget(targetX, targetY, goalNe, goalSe) &&
      withinDistance(x, y, targetX, targetY, this.lookahead) &&
      isSweepClear(nav, x, y, targetX, targetY, radius)
    ) {
      aimAt(x, y, targetX, targetY, targetX, targetY, maxSpeed, this.slowRadius, out);
      return GuidanceStatus.OK;
    }
    if (ne === goalNe && se === goalSe) {
      aimAt(x, y, goalNe + 0.5, goalSe + 0.5, targetX, targetY, maxSpeed, this.slowRadius, out);
      return GuidanceStatus.OK;
    }
    if (nav.isBlocked(ne, se)) {
      return GuidanceStatus.OK;
    }
    if (
      guide.unreachableTick >= 0 &&
      guide.unreachableEpoch === this.epoch &&
      this.tick - guide.unreachableTick < this.retryInterval
    ) {
      return GuidanceStatus.UNREACHABLE;
    }

    const rec = this.routeFor(guide, key, ne, se, goalNe, goalSe);
    if (rec === 'unreachable') {
      return GuidanceStatus.UNREACHABLE;
    }
    if (!rec) {
      return GuidanceStatus.OK;
    }
    rec.lastUsed = this.tick;

    const width = nav.width;
    const cell = ne + se * width;
    let aims = rec.aimsByRadius.get(radius);
    if (!aims) {
      aims = new Map();
      rec.aimsByRadius.set(radius, aims);
    }
    let aimCell = aims.get(cell);
    if (aimCell === undefined) {
      aimCell = this.aimAlong(nav, rec.route, ne + 0.5, se + 0.5, radius, goalNe, goalSe);
      aims.set(cell, aimCell);
    }
    if (!isSweepClear(nav, x, y, (aimCell % width) + 0.5, Math.floor(aimCell / width) + 0.5, radius)) {
      aimCell = this.aimAlong(nav, rec.route, x, y, radius, goalNe, goalSe);
    }
    const aimNe = aimCell % width;
    const aimSe = (aimCell - aimNe) / width;
    aimAt(x, y, aimNe + 0.5, aimSe + 0.5, targetX, targetY, maxSpeed, this.slowRadius, out);
    return GuidanceStatus.OK;
  }

  invalidate(sectors: ReadonlySet<SectorId>, level: Invalidation): void {
    if (sectors.size === 0) {
      return;
    }
    this.epoch++;
    for (const id of sectors) {
      const version = this.versionOf(id);
      if (version === undefined) {
        continue;
      }
      if (level === Invalidation.UNSAFE) {
        this.unsafeAt.set(id, version);
        this.staleAt.delete(id);
      } else {
        if (this.lastInvalidatedVersion(id) !== version - 1) {
          this.unsafeAt.set(id, version - 1);
        }
        this.staleAt.set(id, version);
      }
    }
  }

  private lastInvalidatedVersion(id: SectorId): number {
    return Math.max(
      this.staleAt.get(id) ?? Number.NEGATIVE_INFINITY,
      this.unsafeAt.get(id) ?? Number.NEGATIVE_INFINITY,
    );
  }

  release(agent: AgentId): void {
    this.guides.delete(agent);
  }

  dispose(): void {
    this.routes.clear();
    this.guides.clear();
    this.groupSlots.clear();
    this.staleAt.clear();
    this.unsafeAt.clear();
  }

  saveState(writer: SnapshotWriter): void {
    writer.number(this.epoch);
    writer.number(this.budget);
    writer.number(this.tick);
    writer.number(this.plans);
    writer.numbers([...this.groupSlots].flat());
    this.saveVersionMap(writer, this.staleAt);
    this.saveVersionMap(writer, this.unsafeAt);

    const records = new Map<RouteRecord, number>();
    const collect = (rec: RouteRecord | null) => {
      if (rec && !records.has(rec)) {
        records.set(rec, records.size);
      }
    };
    for (const list of this.routes.values()) {
      list.forEach(collect);
    }
    for (const guide of this.guides.values()) {
      collect(guide.route);
    }
    const fieldIndexByContent = new Map<string, number>();
    const fieldIndex = new Map<FlowField, number>();
    const uniqueFields: FlowField[] = [];
    for (const rec of records.keys()) {
      for (const { flowField } of rec.route.getSteps()) {
        const content = flowField.getCells().join();
        let index = fieldIndexByContent.get(content);
        if (index === undefined) {
          index = uniqueFields.push(flowField) - 1;
          fieldIndexByContent.set(content, index);
        }
        fieldIndex.set(flowField, index);
      }
    }

    writer.number(uniqueFields.length);
    for (const field of uniqueFields) {
      writer.number(field.getSize());
      writer.byteArray(field.getCells());
    }
    writer.number(records.size);
    for (const rec of records.keys()) {
      const target = rec.route.getTarget();
      writer.number(target.ne);
      writer.number(target.se);
      writer.numbers(rec.route.getSteps().flatMap(step => [step.sector.getId(), fieldIndex.get(step.flowField)!]));
      writer.numbers(rec.sectorIds);
      writer.numbers(rec.costFields.map((costField, k) => costField.getVersion() - rec.versions[k]!));
      writer.number(rec.status);
      writer.number(rec.lastUsed);
    }
    writer.number(this.routes.size);
    for (const [key, list] of this.routes) {
      writer.number(key);
      writer.numbers(list.map(rec => records.get(rec)!));
    }
    writer.number(this.guides.size);
    for (const [agent, guide] of this.guides) {
      writer.numbers([
        agent,
        guide.key,
        guide.route ? records.get(guide.route)! : -1,
        guide.unreachableTick,
        guide.unreachableEpoch,
      ]);
    }
  }

  loadState(reader: SnapshotReader): void {
    this.dispose();
    this.epoch = reader.number();
    this.budget = reader.number();
    this.tick = reader.number();
    this.plans = reader.number();
    const slots = reader.numbers();
    for (let k = 0; k < slots.length; k += 2) {
      this.groupSlots.set(slots[k]!, slots[k + 1]!);
    }
    this.loadVersionMap(reader, this.staleAt);
    this.loadVersionMap(reader, this.unsafeAt);

    const fields: FlowField[] = [];
    for (let n = reader.number(); n > 0; n--) {
      const field = new FlowField(reader.number());
      const cells = reader.byteArray();
      if (cells.length !== field.getCells().length) {
        throw new SnapshotError('flow field size differs from the snapshot');
      }
      field.getCells().set(cells);
      fields.push(field);
    }
    const records: RouteRecord[] = [];
    for (let n = reader.number(); n > 0; n--) {
      const target = { ne: reader.number(), se: reader.number() };
      const stepData = reader.numbers();
      const steps: FlowStep[] = [];
      for (let k = 0; k < stepData.length; k += 2) {
        steps.push({ sector: this.sectorOf(stepData[k]!), flowField: fields[stepData[k + 1]!]! });
      }
      const sectorIds = [...reader.numbers()];
      const costFields = sectorIds.map(id => this.sectorOf(id).getCostField());
      const offsets = reader.numbers();
      records.push({
        route: new FlowRoute(this.grid, steps, target),
        costFields,
        sectorIds,
        versions: costFields.map((costField, k) => costField.getVersion() - offsets[k]!),
        status: reader.number(),
        lastUsed: reader.number(),
        aimsByRadius: new Map(),
      });
    }
    for (let n = reader.number(); n > 0; n--) {
      const key = reader.number();
      this.routes.set(
        key,
        [...reader.numbers()].map(index => records[index]!),
      );
    }
    for (let n = reader.number(); n > 0; n--) {
      const [agent, key, route, unreachableTick, unreachableEpoch] = reader.numbers();
      this.guides.set(agent!, {
        key: key!,
        route: route! >= 0 ? records[route!]! : null,
        unreachableTick: unreachableTick!,
        unreachableEpoch: unreachableEpoch!,
      });
    }
  }

  private saveVersionMap(writer: SnapshotWriter, versions: ReadonlyMap<SectorId, number>): void {
    writer.numbers([...versions].flatMap(([id, version]) => [id, this.versionOf(id)! - version]));
  }

  private loadVersionMap(reader: SnapshotReader, versions: Map<SectorId, number>): void {
    const pairs = reader.numbers();
    for (let k = 0; k < pairs.length; k += 2) {
      const id = pairs[k]!;
      versions.set(id, this.sectorOf(id).getCostField().getVersion() - pairs[k + 1]!);
    }
  }

  private sectorOf(id: SectorId) {
    const sector = this.grid.getSector(id);
    if (!sector) {
      throw new SnapshotError(`no sector ${id} in the grid of the snapshot`);
    }
    return sector;
  }

  private routeFor(
    guide: AgentGuide,
    key: number,
    ne: number,
    se: number,
    goalNe: number,
    goalSe: number,
  ): RouteRecord | null | 'unreachable' {
    const own = guide.route;
    if (own && own.status === FRESH && own.route.next(ne, se)) {
      return own;
    }
    const list = this.routes.get(key);
    if (list) {
      for (const rec of list) {
        if (rec.status === FRESH && rec !== own && rec.route.next(ne, se)) {
          guide.route = rec;
          return rec;
        }
      }
    }
    const urgent = own !== null && own.status === UNSAFE;
    if (this.budget > 0 || urgent) {
      if (!urgent) {
        this.budget--;
      }
      const planned = this.plan(key, ne, se, goalNe, goalSe);
      if (!planned) {
        guide.route = null;
        guide.unreachableTick = this.tick;
        guide.unreachableEpoch = this.epoch;
        return 'unreachable';
      }
      guide.unreachableTick = -1;
      guide.route = planned;
      return planned.route.next(ne, se) ? planned : null;
    }
    if (own && own.status === STALE && own.route.next(ne, se)) {
      return own;
    }
    return null;
  }

  private plan(key: number, ne: number, se: number, goalNe: number, goalSe: number): RouteRecord | null {
    this.plans++;
    const target: TileDelta = { ne: goalNe, se: goalSe };
    const route = this.pathfinder.getFlowRoute({ gridId: this.gridId, start: { ne, se }, target });
    if (!route) {
      return null;
    }
    const costFields: CostField[] = [];
    const sectorIds: SectorId[] = [];
    for (const step of route.getSteps()) {
      const cf = step.sector.getCostField();
      if (!costFields.includes(cf)) {
        costFields.push(cf);
        sectorIds.push(step.sector.getId());
      }
    }
    const rec: RouteRecord = {
      route,
      costFields,
      sectorIds,
      versions: costFields.map(cf => cf.getVersion()),
      status: FRESH,
      lastUsed: this.tick,
      aimsByRadius: new Map(),
    };
    const list = this.routes.get(key);
    if (list) {
      list.push(rec);
    } else {
      this.routes.set(key, [rec]);
    }
    return rec;
  }

  private statusOf(rec: RouteRecord): number {
    let status = FRESH;
    for (let k = 0; k < rec.costFields.length; k++) {
      const current = rec.costFields[k]!.getVersion();
      const planned = rec.versions[k]!;
      if (current === planned) {
        continue;
      }
      const id = rec.sectorIds[k]!;
      if ((this.unsafeAt.get(id) ?? Number.NEGATIVE_INFINITY) > planned || this.staleAt.get(id) !== current) {
        return UNSAFE;
      }
      status = STALE;
    }
    return status;
  }

  private versionOf(sectorId: SectorId): number | undefined {
    return this.grid.getSector(sectorId)?.getCostField().getVersion();
  }

  private aimAlong(
    nav: NavigationView,
    route: FlowRoute,
    x: number,
    y: number,
    radius: number,
    goalNe: number,
    goalSe: number,
  ): number {
    const ne = Math.floor(x);
    const se = Math.floor(y);
    const next = route.next(ne, se)!;
    const jumpsToGoal = Math.abs(next.ne - ne) > 1 || Math.abs(next.se - se) > 1;
    if (jumpsToGoal && !isSweepClear(nav, x, y, next.ne + 0.5, next.se + 0.5, radius)) {
      return this.flowStepOf(route, ne, se, nav.width);
    }
    let aimNe = next.ne;
    let aimSe = next.se;
    let curNe = next.ne;
    let curSe = next.se;
    let dirNe = curNe - ne;
    let dirSe = curSe - se;
    let ahead = 1;
    let blocked = false;
    while (ahead < this.lookahead && !(curNe === goalNe && curSe === goalSe)) {
      const further = route.next(curNe, curSe);
      if (!further) {
        break;
      }
      const dNe = further.ne - curNe;
      const dSe = further.se - curSe;
      if (dNe !== dirNe || dSe !== dirSe) {
        if (!(curNe === aimNe && curSe === aimSe)) {
          if (!isSweepClear(nav, x, y, curNe + 0.5, curSe + 0.5, radius)) {
            blocked = true;
            break;
          }
          aimNe = curNe;
          aimSe = curSe;
        }
        dirNe = dNe;
        dirSe = dSe;
      }
      curNe = further.ne;
      curSe = further.se;
      ahead++;
    }
    if (
      !blocked &&
      !(curNe === aimNe && curSe === aimSe) &&
      isSweepClear(nav, x, y, curNe + 0.5, curSe + 0.5, radius)
    ) {
      aimNe = curNe;
      aimSe = curSe;
    }
    return aimNe + aimSe * nav.width;
  }

  private flowStepOf(route: FlowRoute, ne: number, se: number, width: number): number {
    const { sector, flowField } = route.getSteps().at(-1)!;
    const size = this.grid.getSectorSize();
    const origin = sector.getPosition();
    const [dNe, dSe] = FLOW_DELTAS[flowField.getDir(xyToIndex(ne - origin.x * size, se - origin.y * size, size))]!;
    return ne + dNe + (se + dSe) * width;
  }

  private keyOf(group: number, ne: number, se: number, width: number, height: number): number {
    let slot = this.groupSlots.get(group);
    if (slot === undefined) {
      slot = this.groupSlots.size;
      this.groupSlots.set(group, slot);
    }
    return (slot * height + se) * width + ne;
  }
}
