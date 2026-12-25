// Public API — openage-pfadfinder

// --- Library: cost map adapter (src/lib/adapter) ---
export { buildGrid, nearestReachable, reachableFrom } from './lib/adapter/cost-map.js';

// --- Library: field pipeline (src/lib/core) ---
export { CostField } from './lib/core/cost-field.js';
export type { CacheEntry } from './lib/core/field-cache.js';
export { FieldCache, makeCacheKey } from './lib/core/field-cache.js';
export { FlowField } from './lib/core/flow-field.js';
export { IntegrationField } from './lib/core/integration-field.js';
export type { IntegrationFlowPair, IntegratorOptions } from './lib/core/integrator.js';
export { Integrator } from './lib/core/integrator.js';

// --- Library: spatial graph (src/lib/graph) ---
export type { GridOptions } from './lib/graph/grid.js';
export { Grid } from './lib/graph/grid.js';
export { Portal } from './lib/graph/portal.js';
export { Sector } from './lib/graph/sector.js';

// --- Library: internals kept public for compatibility (src/lib/internal) ---
export {
  /** @deprecated Without a replacement: an internal of the search. */
  BinaryHeap,
} from './lib/internal/binary-heap.js';
export {
  /** @deprecated Without a replacement: an internal of the line-of-sight pass. */
  bresenhamLine,
} from './lib/internal/bresenham.js';

// --- Library: pathfinding (src/lib/pathfinding) ---
export type { FlowStep } from './lib/pathfinding/flow-route.js';
export { FlowRoute, isLineWalkable } from './lib/pathfinding/flow-route.js';
export {
  makePath,
  pathFound,
  pathNotFound,
  pathOutOfBounds,
} from './lib/pathfinding/path-result.js';
export type { PathfinderOptions } from './lib/pathfinding/pathfinder.js';
export { Pathfinder } from './lib/pathfinding/pathfinder.js';
export type { PortalLegCosts, PortalStarResult } from './lib/pathfinding/portal-graph.js';
export { PortalNode, portalAStar } from './lib/pathfinding/portal-graph.js';

// --- Shared: flags, constants, coordinates, types (src/shared) ---
export * from './shared/index.js';
