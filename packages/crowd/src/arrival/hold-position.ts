import type { CrowdContext, NeighborList } from '../context.js';
import type { Vec2 } from '../vec2.js';
import type { ArrivalAction, ArrivalBehavior } from './types.js';

/** Agents at rest want to stand still; others push them only through the solver and overlap resolution. */
export class HoldPosition implements ArrivalBehavior {
  readonly kind: string = 'HoldPosition';

  preferredVelocity(_ctx: CrowdContext, _agent: number, _neighbors: NeighborList, out: Vec2): ArrivalAction {
    out.x = 0;
    out.y = 0;
    return 'hold';
  }
}
