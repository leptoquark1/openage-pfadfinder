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
} from '@leptoquark1/openage-pfadfinder';
import { isSweepClear } from '../collision/walls.js';
import type { AgentView, CrowdContext, NavigationView } from '../context.js';
import { integer, nonNegative, positive } from '../options.js';
import { SnapshotError, type SnapshotReader, type SnapshotWriter } from '../snapshot.js';
import type { AgentId } from '../types.js';
import type { Vec2 } from '../vec2.js';
import { aimAt, seesOwnTarget, withinDistance } from './aim.js';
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
 */
export class FlowRouteGuidance implements GuidanceProvider {
  readonly kind: string = 'FlowRouteGuidance';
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
    const { agents, navigation: nav } = ctx;
    const goal: TileDelta = { ne: agents.goalNe(i), se: agents.goalSe(i) };
    const guide = this.guideOf(ctx, i);
    if (nav.isBlocked(goal.ne, goal.se)) {
      return GuidanceStatus.UNREACHABLE;
    }
    if (this.isTargetAhead(agents, i) && seesOwnTarget(ctx, i)) {
      aimAt(agents, i, agents.targetX(i), agents.targetY(i), this.slowRadius, out);
      return GuidanceStatus.OK;
    }
    const cell: TileDelta = { ne: Math.floor(agents.x(i)), se: Math.floor(agents.y(i)) };
    if (isSameCell(cell, goal)) {
      aimAt(agents, i, goal.ne + 0.5, goal.se + 0.5, this.slowRadius, out);
      return GuidanceStatus.OK;
    }
    if (nav.isBlocked(cell.ne, cell.se)) {
      return GuidanceStatus.OK;
    }
    const rec = this.routeFor(guide, cell, goal);
    if (rec === 'unreachable') {
      return GuidanceStatus.UNREACHABLE;
    }
    if (rec) {
      rec.lastUsed = this.tick;
      const aimCell = this.aimCellFor(ctx, i, rec);
      const aimNe = aimCell % nav.width;
      const aimSe = (aimCell - aimNe) / nav.width;
      aimAt(agents, i, aimNe + 0.5, aimSe + 0.5, this.slowRadius, out);
    }
    return GuidanceStatus.OK;
  }

  private guideOf({ agents, navigation }: CrowdContext, i: number): AgentGuide {
    const id = agents.id(i);
    const key = this.keyOf(agents.group(i), agents.goalNe(i), agents.goalSe(i), navigation.width, navigation.height);
    const existing = this.guides.get(id);
    if (existing?.key === key) {
      return existing;
    }
    const guide: AgentGuide = { key, route: null, unreachableTick: -1, unreachableEpoch: -1 };
    this.guides.set(id, guide);
    return guide;
  }

  private isTargetAhead(agents: AgentView, i: number): boolean {
    return withinDistance(agents.x(i), agents.y(i), agents.targetX(i), agents.targetY(i), this.lookahead);
  }

  private aimCellFor({ agents, navigation: nav }: CrowdContext, i: number, rec: RouteRecord): number {
    const x = agents.x(i);
    const y = agents.y(i);
    const radius = agents.radius(i);
    const shared = this.sharedAimCell(nav, rec, Math.floor(x), Math.floor(y), radius);
    const sharedNe = shared % nav.width;
    const sharedSe = Math.floor(shared / nav.width);
    return isSweepClear(nav, x, y, sharedNe + 0.5, sharedSe + 0.5, radius)
      ? shared
      : this.aimAlong(nav, rec.route, x, y, radius);
  }

  private sharedAimCell(nav: NavigationView, rec: RouteRecord, ne: number, se: number, radius: number): number {
    let aims = rec.aimsByRadius.get(radius);
    if (!aims) {
      aims = new Map();
      rec.aimsByRadius.set(radius, aims);
    }
    const cell = ne + se * nav.width;
    let aimCell = aims.get(cell);
    if (aimCell === undefined) {
      aimCell = this.aimAlong(nav, rec.route, ne + 0.5, se + 0.5, radius);
      aims.set(cell, aimCell);
    }
    return aimCell;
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

    const records = this.indexRecords();
    const fieldIndex = this.saveFlowFields(writer, records.keys());
    writer.number(records.size);
    for (const rec of records.keys()) {
      saveRecord(writer, rec, fieldIndex);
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

  private indexRecords(): Map<RouteRecord, number> {
    const shared = [...this.routes.values()].flat();
    const followed = [...this.guides.values()].flatMap(guide => guide.route ?? []);
    return new Map([...new Set([...shared, ...followed])].map((rec, index) => [rec, index]));
  }

  private saveFlowFields(writer: SnapshotWriter, records: Iterable<RouteRecord>): Map<FlowField, number> {
    const indexByContent = new Map<string, number>();
    const fieldIndex = new Map<FlowField, number>();
    const uniqueFields: FlowField[] = [];
    for (const rec of records) {
      for (const { flowField } of rec.route.getSteps()) {
        const content = flowField.getCells().join();
        let index = indexByContent.get(content);
        if (index === undefined) {
          index = uniqueFields.push(flowField) - 1;
          indexByContent.set(content, index);
        }
        fieldIndex.set(flowField, index);
      }
    }
    writer.number(uniqueFields.length);
    for (const field of uniqueFields) {
      writer.number(field.getSize());
      writer.byteArray(field.getCells());
    }
    return fieldIndex;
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

    const fields = loadList(reader, loadFlowField);
    const records = loadList(reader, () => this.loadRecord(reader, fields));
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

  private loadRecord(reader: SnapshotReader, fields: readonly FlowField[]): RouteRecord {
    const target = { ne: reader.number(), se: reader.number() };
    const stepData = reader.numbers();
    const steps: FlowStep[] = [];
    for (let k = 0; k < stepData.length; k += 2) {
      steps.push({ sector: this.sectorOf(stepData[k]!), flowField: fields[stepData[k + 1]!]! });
    }
    const sectorIds = [...reader.numbers()];
    const costFields = sectorIds.map(id => this.sectorOf(id).getCostField());
    const offsets = reader.numbers();
    return {
      route: new FlowRoute(this.grid, steps, target),
      costFields,
      sectorIds,
      versions: costFields.map((costField, k) => costField.getVersion() - offsets[k]!),
      status: reader.number(),
      lastUsed: reader.number(),
      aimsByRadius: new Map(),
    };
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

  private routeFor(guide: AgentGuide, cell: TileDelta, goal: TileDelta): RouteRecord | null | 'unreachable' {
    if (this.waitsForRetry(guide)) {
      return 'unreachable';
    }
    const own = guide.route;
    const fresh = this.freshRouteFrom(guide, cell);
    if (fresh) {
      guide.route = fresh;
      return fresh;
    }
    const urgent = own?.status === UNSAFE;
    if (urgent || this.budget > 0) {
      if (!urgent) {
        this.budget--;
      }
      return this.planFor(guide, cell, goal);
    }
    return own?.status === STALE && own.route.next(cell.ne, cell.se) ? own : null;
  }

  private waitsForRetry(guide: AgentGuide): boolean {
    return (
      guide.unreachableTick >= 0 &&
      guide.unreachableEpoch === this.epoch &&
      this.tick - guide.unreachableTick < this.retryInterval
    );
  }

  private freshRouteFrom({ key, route: own }: AgentGuide, { ne, se }: TileDelta): RouteRecord | undefined {
    const isFreshFromHere = (rec: RouteRecord) => rec.status === FRESH && rec.route.next(ne, se) !== null;
    return own && isFreshFromHere(own) ? own : this.routes.get(key)?.find(isFreshFromHere);
  }

  private planFor(guide: AgentGuide, cell: TileDelta, goal: TileDelta): RouteRecord | null | 'unreachable' {
    const planned = this.plan(guide.key, cell, goal);
    guide.route = planned;
    if (!planned) {
      guide.unreachableTick = this.tick;
      guide.unreachableEpoch = this.epoch;
      return 'unreachable';
    }
    guide.unreachableTick = -1;
    return planned.route.next(cell.ne, cell.se) ? planned : null;
  }

  private plan(key: number, start: TileDelta, target: TileDelta): RouteRecord | null {
    this.plans++;
    const route = this.pathfinder.getFlowRoute({ gridId: this.gridId, start, target, firstLegCosts: 'distance' });
    if (!route) {
      return null;
    }
    const costFields: CostField[] = [];
    const seenCostFields = new Set<CostField>();
    const sectorIds: SectorId[] = [];
    for (const step of route.getSteps()) {
      const cf = step.sector.getCostField();
      if (!seenCostFields.has(cf)) {
        seenCostFields.add(cf);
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

  private aimAlong(nav: NavigationView, route: FlowRoute, x: number, y: number, radius: number): number {
    const canSweepTo = (cell: TileDelta) => isSweepClear(nav, x, y, cell.ne + 0.5, cell.se + 0.5, radius);
    const start: TileDelta = { ne: Math.floor(x), se: Math.floor(y) };
    const first = route.next(start.ne, start.se)!;
    const aim =
      isNeighborCell(start, first) || canSweepTo(first)
        ? this.furthestInSight(route, start, first, canSweepTo)
        : route.nextAlongFlow(start.ne, start.se)!;
    return cellIndex(aim, nav.width);
  }

  private furthestInSight(
    route: FlowRoute,
    start: TileDelta,
    first: TileDelta,
    canSweepTo: (cell: TileDelta) => boolean,
  ): TileDelta {
    let previous = start;
    let current = first;
    let aim = first;
    for (let ahead = 1; ahead < this.lookahead; ahead++) {
      const further = route.next(current.ne, current.se);
      if (!further) {
        break;
      }
      if (turnsAt(previous, current, further) && !isSameCell(current, aim)) {
        if (!canSweepTo(current)) {
          return aim;
        }
        aim = current;
      }
      previous = current;
      current = further;
    }
    return canSweepTo(current) ? current : aim;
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

function saveRecord(writer: SnapshotWriter, rec: RouteRecord, fieldIndex: ReadonlyMap<FlowField, number>): void {
  const target = rec.route.getTarget();
  writer.number(target.ne);
  writer.number(target.se);
  writer.numbers(rec.route.getSteps().flatMap(step => [step.sector.getId(), fieldIndex.get(step.flowField)!]));
  writer.numbers(rec.sectorIds);
  writer.numbers(rec.costFields.map((costField, k) => costField.getVersion() - rec.versions[k]!));
  writer.number(rec.status);
  writer.number(rec.lastUsed);
}

function loadList<T>(reader: SnapshotReader, loadItem: (reader: SnapshotReader) => T): T[] {
  const items: T[] = [];
  for (let n = reader.number(); n > 0; n--) {
    items.push(loadItem(reader));
  }
  return items;
}

function loadFlowField(reader: SnapshotReader): FlowField {
  const field = new FlowField(reader.number());
  const cells = reader.byteArray();
  if (cells.length !== field.getCells().length) {
    throw new SnapshotError('flow field size differs from the snapshot');
  }
  field.getCells().set(cells);
  return field;
}

function cellIndex(cell: TileDelta, width: number): number {
  return cell.ne + cell.se * width;
}

function isSameCell(a: TileDelta, b: TileDelta): boolean {
  return a.ne === b.ne && a.se === b.se;
}

function isNeighborCell(a: TileDelta, b: TileDelta): boolean {
  return Math.abs(b.ne - a.ne) <= 1 && Math.abs(b.se - a.se) <= 1;
}

function turnsAt(previous: TileDelta, current: TileDelta, next: TileDelta): boolean {
  return next.ne - current.ne !== current.ne - previous.ne || next.se - current.se !== current.se - previous.se;
}
