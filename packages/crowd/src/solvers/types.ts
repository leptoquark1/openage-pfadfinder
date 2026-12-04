import type { CrowdContext, NeighborList } from '../context.js';
import type { CrowdLifecycle } from '../lifecycle.js';
import type { Vec2 } from '../vec2.js';

/**
 * Chooses an agent's velocity for the next tick from its preferred velocity
 * and its neighbors, e.g. by social forces or by velocity obstacles. Reads
 * the agents as they were at the start of the tick. Writes the new velocity
 * to `out`; the simulation clamps it to the top speed afterwards. Each
 * solver decides on its own whether it respects `maxAccel`.
 */
export interface VelocitySolver extends CrowdLifecycle {
  solve(ctx: CrowdContext, agent: number, neighbors: NeighborList, preferred: Readonly<Vec2>, out: Vec2): void;
}
