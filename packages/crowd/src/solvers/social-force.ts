import type { CrowdContext, NeighborList } from '../context.js';
import { positive } from '../options.js';
import type { SnapshotReader, SnapshotWriter } from '../snapshot.js';
import { PowerLawAvoidance } from '../steering/power-law.js';
import { Separation } from '../steering/separation.js';
import type { SteeringForce } from '../steering/types.js';
import type { AgentId } from '../types.js';
import type { Vec2 } from '../vec2.js';
import type { VelocitySolver } from './types.js';

export interface SocialForceSolverOptions {
  /** ξ: the goal force `(v_pref − v)/ξ` closes the gap to the preferred velocity in about this time (seconds). Default 0.5. */
  readonly relaxationTime?: number;
}

export interface SocialForceSolverParts {
  /** Accelerations added to the goal force; default `[new PowerLawAvoidance(), new Separation()]`. */
  readonly forces?: readonly SteeringForce[];
}

/**
 * The social force model (Helbing and Molnár, Phys. Rev. E 51, 1995): the
 * goal force `(v_pref − v)/ξ` plus every steering force, clamped to the
 * agent's `maxAccel`, integrated over one timestep.
 *
 * Forwards every lifecycle hook to its forces.
 */
export class SocialForceSolver implements VelocitySolver {
  readonly kind: string = 'SocialForceSolver';
  private relaxationTime = 0.5;
  private readonly steeringForces: readonly SteeringForce[];
  private readonly acc: Vec2 = { x: 0, y: 0 };

  constructor(options: SocialForceSolverOptions & SocialForceSolverParts = {}) {
    this.steeringForces = options.forces ?? [new PowerLawAvoidance(), new Separation()];
    this.configure(options);
  }

  /** Change options while the simulation runs; omitted ones keep their value. */
  configure(options: SocialForceSolverOptions): void {
    this.relaxationTime = positive('relaxationTime', options.relaxationTime ?? this.relaxationTime);
  }

  /** Current options. */
  get options(): Required<SocialForceSolverOptions> {
    return { relaxationTime: this.relaxationTime };
  }

  /** The steering forces, in the order they are added. */
  get forces(): readonly SteeringForce[] {
    return this.steeringForces;
  }

  solve(ctx: CrowdContext, i: number, neighbors: NeighborList, preferred: Readonly<Vec2>, out: Vec2): void {
    const agents = ctx.agents;
    const vx = agents.vx(i);
    const vy = agents.vy(i);
    const acc = this.acc;
    acc.x = (preferred.x - vx) / this.relaxationTime;
    acc.y = (preferred.y - vy) / this.relaxationTime;
    for (const force of this.steeringForces) {
      force.accumulate(ctx, i, neighbors, acc);
    }
    const maxAccel = agents.maxAccel(i);
    if (maxAccel !== Infinity) {
      const len = Math.sqrt(acc.x * acc.x + acc.y * acc.y);
      if (len > maxAccel) {
        acc.x *= maxAccel / len;
        acc.y *= maxAccel / len;
      }
    }
    out.x = vx + acc.x * ctx.dt;
    out.y = vy + acc.y * ctx.dt;
  }

  prepare(ctx: CrowdContext): void {
    for (const force of this.steeringForces) {
      force.prepare?.(ctx);
    }
  }

  release(agent: AgentId): void {
    for (const force of this.steeringForces) {
      force.release?.(agent);
    }
  }

  dispose(): void {
    for (const force of this.steeringForces) {
      force.dispose?.();
    }
  }

  saveState(writer: SnapshotWriter): void {
    for (const force of this.steeringForces) {
      force.saveState?.(writer);
    }
  }

  loadState(reader: SnapshotReader): void {
    for (const force of this.steeringForces) {
      force.loadState?.(reader);
    }
  }
}
