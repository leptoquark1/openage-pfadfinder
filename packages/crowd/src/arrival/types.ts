import type { CrowdContext, NeighborList } from '../context.js';
import type { CrowdLifecycle } from '../lifecycle.js';
import type { Vec2 } from '../vec2.js';

/**
 * What an agent at rest does next:
 *
 * - `'hold'`: it rests at its home; a `YIELDING` agent turns `ARRIVED`
 *   (with a goal) or `IDLE` (without one) again.
 * - `'yield'`: it steps aside or returns home; it turns `YIELDING`.
 * - `'settle'`: it gives up returning home; its current position becomes
 *   home and it turns `ARRIVED` or `IDLE` at once.
 */
export type ArrivalAction = 'hold' | 'yield' | 'settle';

/**
 * The preferred velocity of agents without active guidance (`ARRIVED`,
 * `IDLE`, `YIELDING`), e.g. to make room for passing agents. Reads the
 * agents as they were at the start of the tick.
 */
export interface ArrivalBehavior extends CrowdLifecycle {
  preferredVelocity(ctx: CrowdContext, agent: number, neighbors: NeighborList, out: Vec2): ArrivalAction;
}
