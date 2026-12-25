import type { AgentView, CrowdContext, NeighborList } from '../context.js';
import { nonNegative, positive } from '../options.js';
import type { Vec2 } from '../vec2.js';
import { strictCos } from '../strict-math.js';
import { timeToCollision } from './ttc.js';
import type { PreferredVelocityModifier } from './types.js';

export interface SideRuleOptions {
  /** `'right'` (default) or `'left'`: the side agents keep to in counter-flow. */
  readonly side?: 'right' | 'left';
  /** Largest turn, as the lateral share of the speed before renormalizing. Default 1 (45°). */
  readonly strength?: number;
  /** Counter-flow (and following, for overtaking) within this angle counts (degrees). Default 45. */
  readonly angle?: number;
  /** Look-ahead: collisions further away than this (seconds) are ignored. Default 2. */
  readonly horizon?: number;
  /** The bodies count this much wider for the collision test. Default 1.5. */
  readonly inflate?: number;
  /**
   * A neighbor already offset towards the side the agent would turn to by
   * more than this share of the combined radius is passed the natural way,
   * without bias. Default 0.5.
   */
  readonly lateral?: number;
  /** Overtake slower agents ahead on the other side (left when keeping right). Default true. */
  readonly overtake?: boolean;
  /** Only agents slower than this share of the own speed are overtaken. Default 0.75. */
  readonly overtakeBelow?: number;
}

const KEEP = 0;
const DODGE = 1;
const OVERTAKE = -1;

/**
 * The side rule of pedestrian traffic: in counter-flow people dodge to the
 * same side, which turns two opposing streams into lanes (Moussaïd et al.,
 * Proc. R. Soc. B 276, 2009).
 *
 * When a neighbor comes head-on (within `angle` of opposite heading) on a
 * collision course within `horizon`, the agent's preferred velocity turns
 * towards its own right (or left), by up to `strength`, the more the sooner
 * they would collide. "Right" is relative to the agent's own heading; for
 * two agents passing each other that is opposite directions in the world,
 * so they part. A neighbor clearly on that side already is passed the
 * natural way: both agents of the pair see the same offset, so they always
 * agree.
 *
 * With `overtake`, a clearly slower agent ahead walking the same way
 * (within `angle`, below `overtakeBelow` of the own speed) is passed on the
 * other side — keep right, overtake left — unless there is counter-flow to
 * dodge. This also breaks the symmetry of an agent stuck exactly behind
 * another, where predictive avoidance has no lateral component.
 *
 * Acts on the preferred velocity, before avoidance, so avoidance keeps the
 * last word on the direction. Keeps the speed.
 */
export class SideRule implements PreferredVelocityModifier {
  readonly kind: string = 'SideRule';
  private current: Required<SideRuleOptions> = {
    side: 'right',
    strength: 1,
    angle: 45,
    horizon: 2,
    inflate: 1.5,
    lateral: 0.5,
    overtake: true,
    overtakeBelow: 0.75,
  };
  private side = 1;
  private strength = 1;
  private cosAngle = strictCos(Math.PI / 4);
  private horizon = 2;
  private inflate = 1.5;
  private lateral = 0.5;
  private overtake = true;
  private overtakeBelow = 0.75;

  constructor(options: SideRuleOptions = {}) {
    this.configure(options);
  }

  /** Change options while the simulation runs; omitted ones keep their value. */
  configure(options: SideRuleOptions): void {
    const next = { ...this.current, ...definedOnly(options) };
    if (next.side !== 'right' && next.side !== 'left') {
      throw new RangeError(`side must be 'right' or 'left', got ${String(next.side)}`);
    }
    if (!(next.angle >= 0 && next.angle <= 90)) {
      throw new RangeError(`angle must be between 0 and 90 degrees, got ${next.angle}`);
    }
    nonNegative('strength', next.strength);
    positive('horizon', next.horizon);
    positive('inflate', next.inflate);
    nonNegative('lateral', next.lateral);
    nonNegative('overtakeBelow', next.overtakeBelow);
    this.side = next.side === 'right' ? 1 : -1;
    this.strength = next.strength;
    this.cosAngle = strictCos((next.angle * Math.PI) / 180);
    this.horizon = next.horizon;
    this.inflate = next.inflate;
    this.lateral = next.lateral;
    this.overtake = next.overtake;
    this.overtakeBelow = next.overtakeBelow;
    this.current = next;
  }

  /** Current options. */
  get options(): Required<SideRuleOptions> {
    return { ...this.current };
  }

  apply(ctx: CrowdContext, i: number, neighbors: NeighborList, v: Vec2): void {
    const speed = Math.sqrt(v.x * v.x + v.y * v.y);
    if (speed < 1e-9) {
      return;
    }
    const agents = ctx.agents;
    const fx = v.x / speed;
    const fy = v.y / speed;
    let counter = 0;
    let passing = 0;
    for (let n = 0; n < neighbors.count; n++) {
      const j = neighbors.index[n]!;
      const turn = this.turnFor(agents, i, j, fx, fy, speed);
      if (turn === DODGE) {
        counter = Math.max(counter, this.urgencyOf(agents, i, j, v, turn));
      } else if (turn === OVERTAKE) {
        passing = Math.max(passing, this.urgencyOf(agents, i, j, v, turn));
      }
    }
    const weight = counter > 0 ? counter : -passing;
    if (weight === 0) {
      return;
    }
    const k = this.side * this.strength * weight;
    const nx = fx - fy * k;
    const ny = fy + fx * k;
    const len = Math.sqrt(nx * nx + ny * ny);
    v.x = (nx / len) * speed;
    v.y = (ny / len) * speed;
  }

  private turnFor(agents: AgentView, i: number, j: number, fx: number, fy: number, speed: number): number {
    const isAhead = fx * (agents.x(j) - agents.x(i)) + fy * (agents.y(j) - agents.y(i)) > 0;
    const vx = agents.vx(j);
    const vy = agents.vy(j);
    const otherSpeed = Math.sqrt(vx * vx + vy * vy);
    if (!isAhead || otherSpeed < 1e-9) {
      return KEEP;
    }
    const heading = (fx * vx + fy * vy) / otherSpeed;
    if (heading < -this.cosAngle) {
      return DODGE;
    }
    return this.overtake && heading > this.cosAngle && otherSpeed < speed * this.overtakeBelow ? OVERTAKE : KEEP;
  }

  private urgencyOf(agents: AgentView, i: number, j: number, v: Readonly<Vec2>, turn: number): number {
    const speed = Math.sqrt(v.x * v.x + v.y * v.y);
    const relX = agents.x(j) - agents.x(i);
    const relY = agents.y(j) - agents.y(i);
    const combinedRadius = agents.radius(i) + agents.radius(j);
    const offsetToRight = relX * -(v.y / speed) + relY * (v.x / speed);
    if (turn * this.side * offsetToRight > this.lateral * combinedRadius) {
      return 0;
    }
    const tau = timeToCollision(-relX, -relY, v.x - agents.vx(j), v.y - agents.vy(j), combinedRadius * this.inflate);
    return tau < this.horizon ? 1 - tau / this.horizon : 0;
  }
}

function definedOnly<T extends object>(options: T): Partial<T> {
  return Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined)) as Partial<T>;
}
