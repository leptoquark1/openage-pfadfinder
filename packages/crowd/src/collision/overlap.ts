import type { AgentStore } from '../agents.js';
import type { NavigationView } from '../context.js';
import { integer, nonNegative, positive } from '../options.js';
import type { SpatialHash } from '../spatial-hash.js';
import { fallbackDirection } from '../steering/fallback.js';
import type { Vec2 } from '../vec2.js';
import { moveWithWalls } from './walls.js';

export interface OverlapResolverOptions {
  /** Solver passes per tick. Default 4. */
  readonly iterations?: number;
  /** Share of an overlap removed per pass (0..1]. Default 1. */
  readonly stiffness?: number;
}

/**
 * Removes the overlaps between agents that are left after the forces:
 * positional correction, each agent of a pair moved half the overlap apart.
 *
 * Gauss–Seidel passes over the pairs in ascending (lower, higher) index, a
 * fixed order, so the result is deterministic. One pass is not enough in
 * a jam (fixing one pair can push into the next), hence several, each
 * followed by moving the agents' corrections against the walls.
 */
export class OverlapResolver {
  readonly kind: string = 'OverlapResolver';
  private iterations = 4;
  private stiffness = 1;
  private readonly pos: Vec2 = { x: 0, y: 0 };
  private readonly vel: Vec2 = { x: 0, y: 0 };
  private readonly dir: Vec2 = { x: 0, y: 0 };
  private prevX = new Float64Array(16);
  private prevY = new Float64Array(16);

  constructor(options: OverlapResolverOptions = {}) {
    this.configure(options);
  }

  /** Change options while the simulation runs; omitted ones keep their value. */
  configure(options: OverlapResolverOptions): void {
    const iterations = integer('iterations', nonNegative('iterations', options.iterations ?? this.iterations));
    const stiffness = positive('stiffness', options.stiffness ?? this.stiffness);
    if (stiffness > 1) {
      throw new RangeError(`stiffness must be at most 1, got ${stiffness}`);
    }
    this.iterations = iterations;
    this.stiffness = stiffness;
  }

  /** Current options. */
  get options(): Required<OverlapResolverOptions> {
    return { iterations: this.iterations, stiffness: this.stiffness };
  }

  /** Run the passes; `hash` is rebuilt as needed. Returns the overlap left (sum of depths). */
  resolve(store: AgentStore, hash: SpatialHash, nav: NavigationView): number {
    let left = 0;
    const n = store.count;
    if (this.prevX.length < n) {
      this.prevX = new Float64Array(Math.max(n, this.prevX.length * 2));
      this.prevY = new Float64Array(this.prevX.length);
    }
    for (let it = 0; it < this.iterations; it++) {
      hash.build(store);
      this.prevX.set(store.px.subarray(0, n));
      this.prevY.set(store.py.subarray(0, n));
      left = this.pass(store, hash);
      for (let i = 0; i < n; i++) {
        const x0 = this.prevX[i]!;
        const y0 = this.prevY[i]!;
        const dx = store.px[i]! - x0;
        const dy = store.py[i]! - y0;
        this.pos.x = x0;
        this.pos.y = y0;
        this.vel.x = store.pvx[i]!;
        this.vel.y = store.pvy[i]!;
        moveWithWalls(nav, this.pos, this.vel, store.rad[i]!, dx, dy);
        store.px[i] = this.pos.x;
        store.py[i] = this.pos.y;
        store.pvx[i] = this.vel.x;
        store.pvy[i] = this.vel.y;
      }
      if (left === 0) {
        break;
      }
    }
    return left;
  }

  private pass(store: AgentStore, hash: SpatialHash): number {
    let total = 0;
    const maxR = store.maxRadius;
    for (let i = 0; i < store.count; i++) {
      const ri = store.rad[i]!;
      const n = hash.gather(store.px[i]!, store.py[i]!, ri + maxR);
      const cand = hash.candidates();
      for (let c = 0; c < n; c++) {
        const j = cand[c]!;
        if (j <= i) {
          continue;
        }
        const r = ri + store.rad[j]!;
        const dx = store.px[i]! - store.px[j]!;
        const dy = store.py[i]! - store.py[j]!;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r) {
          continue;
        }
        const d = Math.sqrt(d2);
        if (d > 1e-9) {
          this.dir.x = dx / d;
          this.dir.y = dy / d;
        } else {
          fallbackDirection(store.ids[i]!, store.ids[j]!, this.dir);
        }
        const depth = r - d;
        total += depth;
        const push = (depth * this.stiffness) / 2;
        store.px[i]! += this.dir.x * push;
        store.py[i]! += this.dir.y * push;
        store.px[j]! -= this.dir.x * push;
        store.py[j]! -= this.dir.y * push;
      }
    }
    return total;
  }
}
