import type { CrowdSimulation } from '@leptoquark1/openage-pfadfinder-crowd';
import type { Crowd } from './crowd.js';

/** What a determinism check found so far. */
export interface DeterminismReport {
  readonly ticks: number;
  readonly totalTicks: number;
  /** Most agents whose state, position or velocity differed after one tick. */
  readonly differingAgents: number;
  /** Largest position deviation of one agent between the two crowds (cells). */
  readonly maxDeviation: number;
  /** `running`, `done` after `totalTicks`, or `ended` early by a grid or crowd rebuild. */
  readonly status: 'running' | 'done' | 'ended';
}

/** Every crowd call that changes the simulation; the check makes both copies receive it. */
const MUTATING_CALLS = new Set<PropertyKey>([
  'addAgent',
  'removeAgent',
  'setGoal',
  'setMaxSpeed',
  'teleport',
  'applyTerrain',
  'plan',
  'step',
]);

/**
 * Runs a shadow copy of the crowd, restored from a snapshot onto a
 * pathfinder of its own, next to the real one and compares them after
 * every tick: lockstep means both stay bit-identical. The world drives the
 * real crowd through `crowd`, which forwards every mutating call to both.
 */
export class DeterminismCheck {
  readonly crowd: CrowdSimulation;
  private readonly main: CrowdSimulation;
  readonly shadow: Crowd;
  private readonly totalTicks: number;
  private ticks = 0;
  private differingAgents = 0;
  private maxDeviation = 0;
  private status: DeterminismReport['status'] = 'running';

  constructor(main: CrowdSimulation, shadow: Crowd, totalTicks: number) {
    this.main = main;
    this.shadow = shadow;
    this.totalTicks = totalTicks;
    this.crowd = mirrored(main, shadow.simulation);
  }

  get done(): boolean {
    return this.status !== 'running' || this.ticks >= this.totalTicks;
  }

  /** Compare both crowds after a tick. */
  afterStep(): void {
    this.ticks++;
    const a = this.main.agents;
    const b = this.shadow.simulation.agents;
    let differing = Math.abs(a.count - b.count);
    for (let i = 0; i < Math.min(a.count, b.count); i++) {
      const deviation = Math.hypot(a.x(i) - b.x(i), a.y(i) - b.y(i));
      this.maxDeviation = Math.max(this.maxDeviation, a.id(i) === b.id(i) ? deviation : Infinity);
      if (
        a.id(i) !== b.id(i) ||
        a.state(i) !== b.state(i) ||
        deviation !== 0 ||
        a.vx(i) !== b.vx(i) ||
        a.vy(i) !== b.vy(i)
      ) {
        differing++;
      }
    }
    this.differingAgents = Math.max(this.differingAgents, differing);
  }

  report(): DeterminismReport {
    return {
      ticks: this.ticks,
      totalTicks: this.totalTicks,
      differingAgents: this.differingAgents,
      maxDeviation: this.maxDeviation,
      status: this.status === 'running' && this.ticks >= this.totalTicks ? 'done' : this.status,
    };
  }

  /** Stop the check: `ended` before all ticks ran, e.g. on a grid or crowd rebuild. */
  stop(): void {
    if (this.status === 'running') {
      this.status = this.ticks >= this.totalTicks ? 'done' : 'ended';
    }
    this.shadow.simulation.dispose();
  }
}

function mirrored(main: CrowdSimulation, shadow: CrowdSimulation): CrowdSimulation {
  return new Proxy(main, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') {
        return value;
      }
      if (!MUTATING_CALLS.has(key)) {
        return value.bind(target);
      }
      return (...args: unknown[]) => {
        (Reflect.get(shadow, key, shadow) as (...a: unknown[]) => unknown).apply(shadow, args);
        return value.apply(target, args);
      };
    },
  });
}
