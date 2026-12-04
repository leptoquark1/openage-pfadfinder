import type { CrowdContext } from '../context.js';
import type { CrowdLifecycle } from '../lifecycle.js';

/** All agents that got the same goal without a target, for one (group, goal) pair. */
export interface TargetRequest {
  readonly group: number;
  readonly goalNe: number;
  readonly goalSe: number;
  /** Agent indices (see `AgentView`), ascending id. Their targets are still pending. */
  readonly agents: readonly number[];
  /** Out: one target per agent, parallel to `agents`. */
  readonly targetX: Float64Array;
  readonly targetY: Float64Array;
}

/**
 * Chooses the point within the goal each agent heads for, e.g. the goal
 * cell center for everyone or a slot of its own. The simulation collects
 * the agents that got a goal without a target and hands them over at the
 * start of the next `step()` or `plan()`, one request per (group, goal),
 * ordered by their lowest agent id, so one order to many agents forms one
 * batch.
 */
export interface TargetAssigner extends CrowdLifecycle {
  assign(ctx: CrowdContext, request: TargetRequest): void;
}
