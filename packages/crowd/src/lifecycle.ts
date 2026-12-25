import type { CrowdContext } from './context.js';
import type { SnapshotReader, SnapshotWriter } from './snapshot.js';
import type { AgentId } from './types.js';

/**
 * Optional hooks of every extension point (modifier, force, solver, target
 * assigner, arrival behavior). The simulation calls them on its top-level
 * components only; a component built from parts forwards them.
 *
 * Per-agent state belongs in a `Map<AgentId, …>` used for lookups only,
 * never for an iteration that decides a result.
 */
export interface CrowdLifecycle {
  readonly kind?: string;
  /** Once per tick, after the guidance prepared its routes. */
  prepare?(ctx: CrowdContext): void;
  /** The agent was removed or got a new goal: drop what is kept for it. */
  release?(agent: AgentId): void;
  dispose?(): void;
  saveState?(writer: SnapshotWriter): void;
  loadState?(reader: SnapshotReader): void;
}
