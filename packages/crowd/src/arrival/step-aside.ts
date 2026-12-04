import type { AgentView, CrowdContext, NeighborList } from '../context.js';
import { nonNegative, positive } from '../options.js';
import type { SnapshotReader, SnapshotWriter } from '../snapshot.js';
import { fallbackDirection } from '../steering/fallback.js';
import { timeToCollision } from '../steering/ttc.js';
import { type AgentId, AgentState } from '../types.js';
import type { Vec2 } from '../vec2.js';
import type { ArrivalAction, ArrivalBehavior } from './types.js';

export interface StepAsideReturnHomeOptions {
  /** A mover counts as a threat when it would touch the agent within this time (seconds). Default 1.5. */
  readonly horizon?: number;
  /** The bodies count this much wider for the collision test. Default 1.3. */
  readonly inflate?: number;
  /** Movers are looked for within this distance (cells). Default 3. */
  readonly lookRadius?: number;
  /** Speed of stepping aside and of returning home, as a share of the agent's top speed. Default 0.7. */
  readonly sideStepSpeed?: number;
  /** Time without a threat before the agent returns home (seconds). Default 1. */
  readonly returnDelay?: number;
  /** The agent counts as home within this distance of it (cells). Default 0.1. */
  readonly homeTolerance?: number;
  /** An agent that comes no closer to its home for this long settles where it is (seconds). Default 4. */
  readonly giveUpTime?: number;
}

interface ReturnProgress {
  closest: number;
  sinceTick: number;
}

/** Returning home slows down within this time of the home (seconds). */
const RETURN_BRAKING_TIME = 0.5;
/** Getting closer to home by less than this (cells) is no progress. */
const PROGRESS_STEP = 0.05;

/**
 * Agents at rest make room for movers and return to their home afterwards,
 * as parked units in RTS games do.
 *
 * Threats are `MOVING` and `STUCK` agents within `lookRadius` on a
 * collision course with the agent's spot within `horizon` (with bodies
 * `inflate` times wider; the agent's own motion does not count),
 * and `YIELDING` agents that stepped aside on the previous tick, so a
 * yielding agent passes the yield on to the next row. Agents returning
 * home are no threat: two agents with one home would push each other
 * aside forever. The
 * agent steps sideways, away from the most imminent mover's line of
 * travel; a mover at rest is avoided straight away from it. After
 * `returnDelay` without a threat it returns home, braking on the way, and
 * rests again within `homeTolerance`. When another agent occupies its
 * home and it gets no closer for `giveUpTime`, it settles where it is.
 *
 * Looks for movers with `ctx.neighbors.within()` instead of the nearest
 * neighbors: inside a dense parked block those are all parked agents.
 */
export class StepAsideReturnHome implements ArrivalBehavior {
  private current: Required<StepAsideReturnHomeOptions> = {
    horizon: 1.5,
    inflate: 1.3,
    lookRadius: 3,
    sideStepSpeed: 0.7,
    returnDelay: 1,
    homeTolerance: 0.1,
    giveUpTime: 4,
  };
  private readonly lastThreatTick = new Map<AgentId, number>();
  private readonly returnProgress = new Map<AgentId, ReturnProgress>();
  /** Agents that stepped aside on the previous tick, for lookups during this one. */
  private readonly steppedAside = new Set<AgentId>();
  private readonly found: number[] = [];
  private readonly away: Vec2 = { x: 0, y: 0 };

  constructor(options: StepAsideReturnHomeOptions = {}) {
    this.configure(options);
  }

  /** Change options while the simulation runs; omitted ones keep their value. */
  configure(options: StepAsideReturnHomeOptions): void {
    const next = {
      horizon: positive('horizon', options.horizon ?? this.current.horizon),
      inflate: positive('inflate', options.inflate ?? this.current.inflate),
      lookRadius: positive('lookRadius', options.lookRadius ?? this.current.lookRadius),
      sideStepSpeed: positive('sideStepSpeed', options.sideStepSpeed ?? this.current.sideStepSpeed),
      returnDelay: nonNegative('returnDelay', options.returnDelay ?? this.current.returnDelay),
      homeTolerance: positive('homeTolerance', options.homeTolerance ?? this.current.homeTolerance),
      giveUpTime: positive('giveUpTime', options.giveUpTime ?? this.current.giveUpTime),
    };
    this.current = next;
  }

  /** Current options. */
  get options(): Required<StepAsideReturnHomeOptions> {
    return { ...this.current };
  }

  prepare(ctx: CrowdContext): void {
    this.steppedAside.clear();
    for (const [agent, tick] of this.lastThreatTick) {
      if (tick === ctx.tick - 1) {
        this.steppedAside.add(agent);
      }
    }
  }

  preferredVelocity(ctx: CrowdContext, i: number, _neighbors: NeighborList, out: Vec2): ArrivalAction {
    out.x = 0;
    out.y = 0;
    const agents = ctx.agents;
    const id = agents.id(i);
    const speed = this.current.sideStepSpeed * agents.maxSpeed(i);
    if (this.stepAside(ctx, i, out)) {
      out.x *= speed;
      out.y *= speed;
      this.lastThreatTick.set(id, ctx.tick);
      this.returnProgress.delete(id);
      return 'yield';
    }
    const dx = agents.homeX(i) - agents.x(i);
    const dy = agents.homeY(i) - agents.y(i);
    const toHome = Math.sqrt(dx * dx + dy * dy);
    if (toHome <= this.current.homeTolerance) {
      this.release(id);
      return 'hold';
    }
    const yielding = agents.state(i) === AgentState.YIELDING;
    const calm = (ctx.tick - (this.lastThreatTick.get(id) ?? Number.NEGATIVE_INFINITY)) * ctx.dt;
    if (calm < this.current.returnDelay) {
      return yielding ? 'yield' : 'hold';
    }
    let progress = this.returnProgress.get(id);
    if (!progress || toHome < progress.closest - PROGRESS_STEP) {
      progress = { closest: toHome, sinceTick: ctx.tick };
      this.returnProgress.set(id, progress);
    } else if ((ctx.tick - progress.sinceTick) * ctx.dt >= this.current.giveUpTime) {
      this.release(id);
      return 'settle';
    }
    const returnSpeed = Math.min(speed, toHome / RETURN_BRAKING_TIME);
    out.x = (dx / toHome) * returnSpeed;
    out.y = (dy / toHome) * returnSpeed;
    return 'yield';
  }

  /** Unit direction away from the most imminent mover into `out`; false without a threat. */
  private stepAside(ctx: CrowdContext, i: number, out: Vec2): boolean {
    const agents = ctx.agents;
    const x = agents.x(i);
    const y = agents.y(i);
    let threat = -1;
    let soonest = this.current.horizon;
    for (const j of ctx.neighbors.within(x, y, this.current.lookRadius, this.found)) {
      if (j === i || !this.isMover(agents, j)) {
        continue;
      }
      const tau = timeToCollision(
        x - agents.x(j),
        y - agents.y(j),
        -agents.vx(j),
        -agents.vy(j),
        (agents.radius(i) + agents.radius(j)) * this.current.inflate,
      );
      if (tau < soonest) {
        soonest = tau;
        threat = j;
      }
    }
    if (threat < 0) {
      return false;
    }
    const relX = x - agents.x(threat);
    const relY = y - agents.y(threat);
    const vx = agents.vx(threat);
    const vy = agents.vy(threat);
    const moverSpeed = Math.sqrt(vx * vx + vy * vy);
    if (moverSpeed < 1e-9) {
      const distance = Math.sqrt(relX * relX + relY * relY);
      if (distance < 1e-9) {
        fallbackDirection(agents.id(i), agents.id(threat), out);
      } else {
        out.x = relX / distance;
        out.y = relY / distance;
      }
      return true;
    }
    const leftX = -vy / moverSpeed;
    const leftY = vx / moverSpeed;
    let side = relX * leftX + relY * leftY;
    if (side === 0) {
      fallbackDirection(agents.id(i), agents.id(threat), this.away);
      side = this.away.x * leftX + this.away.y * leftY;
    }
    const sign = side >= 0 ? 1 : -1;
    out.x = leftX * sign;
    out.y = leftY * sign;
    return true;
  }

  /** Moving and stuck agents, and yielding ones that stepped aside on the previous tick; not those returning home. */
  private isMover(agents: AgentView, j: number): boolean {
    const state = agents.state(j);
    return (
      state === AgentState.MOVING ||
      state === AgentState.STUCK ||
      (state === AgentState.YIELDING && this.steppedAside.has(agents.id(j)))
    );
  }

  release(agent: AgentId): void {
    this.lastThreatTick.delete(agent);
    this.returnProgress.delete(agent);
  }

  dispose(): void {
    this.lastThreatTick.clear();
    this.returnProgress.clear();
    this.steppedAside.clear();
  }

  saveState(writer: SnapshotWriter): void {
    writer.numbers([...this.lastThreatTick].sort((a, b) => a[0] - b[0]).flat());
    writer.numbers(
      [...this.returnProgress]
        .sort((a, b) => a[0] - b[0])
        .flatMap(([agent, progress]) => [agent, progress.closest, progress.sinceTick]),
    );
  }

  loadState(reader: SnapshotReader): void {
    this.dispose();
    const threats = reader.numbers();
    for (let k = 0; k < threats.length; k += 2) {
      this.lastThreatTick.set(threats[k]!, threats[k + 1]!);
    }
    const progress = reader.numbers();
    for (let k = 0; k < progress.length; k += 3) {
      this.returnProgress.set(progress[k]!, { closest: progress[k + 1]!, sinceTick: progress[k + 2]! });
    }
  }
}
