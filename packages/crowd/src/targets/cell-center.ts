import type { CrowdContext } from '../context.js';
import type { TargetAssigner, TargetRequest } from './types.js';

/** Every agent heads for the center of its goal cell. */
export class CellCenterTargets implements TargetAssigner {
  readonly kind: string = 'CellCenterTargets';

  assign(_ctx: CrowdContext, request: TargetRequest): void {
    request.targetX.fill(request.goalNe + 0.5, 0, request.agents.length);
    request.targetY.fill(request.goalSe + 0.5, 0, request.agents.length);
  }
}
