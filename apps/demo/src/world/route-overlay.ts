import {
  FLOW_PATHABLE_MASK,
  type FlowField,
  type FlowRoute,
  type SectorId,
  type Waypoint,
} from '@leptoquark1/openage-pfadfinder';
import { SECTOR_SIZE } from './geometry.js';
import type { MapLayers } from './map-layers.js';
import type { Mob, MobMotion } from './mob-motion.js';
import type { PerfMeter } from './perf.js';

/** Mob traces refreshed per planning tick, so a large crowd spreads over ticks. */
const TRACES_PER_TICK = 12;

/** What the canvas shows of the routes: the flow cells in use and the trace of every mob. */
export class RouteOverlay {
  private readonly layers: MapLayers;
  private readonly motion: MobMotion;
  private readonly perf: PerfMeter;
  private readonly goalOf: (mob: Mob) => Waypoint | null;
  private readonly flow = new Map<SectorId, Uint8Array>();
  private flowStale = true;
  private traceCursor = 0;

  constructor(layers: MapLayers, motion: MobMotion, perf: PerfMeter, goalOf: (mob: Mob) => Waypoint | null) {
    this.layers = layers;
    this.motion = motion;
    this.perf = perf;
    this.goalOf = goalOf;
  }

  activeRoutes(): FlowRoute[] {
    return [...new Set(this.motion.mobs.map(mob => mob.route).filter(route => route !== null))];
  }

  /**
   * Flow cells of the routes the mobs currently follow, per sector. Where
   * several routes cover a cell, the first one wins.
   */
  flowCells(): ReadonlyMap<SectorId, Uint8Array> {
    if (this.flowStale) {
      this.flowStale = false;
      this.rebuildFlow();
    }
    return this.flow;
  }

  /** Runs after each planning tick. */
  refresh(): void {
    this.flowStale = true;
    this.refreshTraces();
  }

  private rebuildFlow(): void {
    this.flow.clear();
    const merged = new Set<FlowField>();
    for (const route of this.activeRoutes()) {
      for (const { sector, flowField } of route.getSteps()) {
        if (!merged.has(flowField)) {
          merged.add(flowField);
          this.mergeFlow(sector.getId(), flowField.getCells());
        }
      }
    }
  }

  private mergeFlow(sectorId: SectorId, source: Uint8Array): void {
    let cells = this.flow.get(sectorId);
    if (!cells) {
      cells = new Uint8Array(SECTOR_SIZE * SECTOR_SIZE);
      this.flow.set(sectorId, cells);
    }
    for (let i = 0; i < cells.length; i++) {
      if ((cells[i]! & FLOW_PATHABLE_MASK) === 0) {
        cells[i] = source[i]!;
      }
    }
  }

  /** Traces mobs with an outdated trace first and spends the rest of the budget round-robin. */
  private refreshTraces(): void {
    const { mobs, version } = this.motion;
    if (mobs.length === 0) {
      this.perf.setCounter('Traces', 0);
      return;
    }
    this.perf.begin('Traces');
    const outdated = mobs.filter(mob => mob.traceVersion < version).slice(0, TRACES_PER_TICK);
    const current = mobs.filter(mob => mob.traceVersion >= version);
    const roundRobin = Math.min(TRACES_PER_TICK - outdated.length, current.length);
    for (const mob of outdated) {
      this.trace(mob);
    }
    for (let i = 0; i < roundRobin; i++) {
      this.trace(current[(this.traceCursor + i) % current.length]!);
    }
    if (current.length > 0) {
      this.traceCursor = (this.traceCursor + roundRobin) % current.length;
    }
    this.perf.end('Traces');
    this.perf.setCounter('Traces', outdated.length + roundRobin);
  }

  /**
   * Follow the mob's route from its cell to its goal. The trace is the line
   * drawn on the canvas; `blocked` means the library has no way to the goal.
   */
  private trace(mob: Mob): void {
    mob.traceVersion = this.motion.version;
    const goal = this.goalOf(mob);
    const start = this.layers.cellAt(mob.x, mob.y);
    if (!goal || !start) {
      mob.trace = [];
      mob.blocked = goal !== null;
      return;
    }
    const path = this.motion.pathOf(mob);
    if (path === undefined && mob.route) {
      const { trace, reached } = this.walk(mob.route, start, goal);
      mob.trace = trace;
      mob.blocked = !reached && this.motion.isUnreachable(mob);
      return;
    }
    mob.trace = path ? [start, ...path] : [start];
    mob.blocked = this.motion.isUnreachable(mob);
    const approach = path === undefined ? this.motion.straightApproachOf(mob) : null;
    if (approach && !isSameCell(approach, start)) {
      mob.trace.push(approach);
    }
  }

  private walk(route: FlowRoute, start: Waypoint, goal: Waypoint): { trace: Waypoint[]; reached: boolean } {
    const trace = [start];
    const maxSteps = this.layers.cols * this.layers.rows;
    let current: Waypoint | null = start;
    while (current && trace.length <= maxSteps) {
      if (isSameCell(current, goal)) {
        return { trace, reached: true };
      }
      current = route.next(current.ne, current.se);
      if (current) {
        trace.push(current);
      }
    }
    return { trace, reached: false };
  }
}

function isSameCell(a: Waypoint, b: Waypoint): boolean {
  return a.ne === b.ne && a.se === b.se;
}
