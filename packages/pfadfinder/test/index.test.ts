import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as library from '../src/index.ts';

describe('library', () => {
  it('exports exactly the public API', () => {
    expect(Object.keys(library).sort()).toEqual([
      'BinaryHeap',
      'COST_IMPASSABLE',
      'COST_INIT',
      'COST_MAX',
      'COST_MIN',
      'CostField',
      'FLOW_DIR_MASK',
      'FLOW_FLAGS_MASK',
      'FLOW_INIT',
      'FLOW_LOS_MASK',
      'FLOW_PATHABLE_MASK',
      'FLOW_TARGET_MASK',
      'FieldCache',
      'FlowDir',
      'FlowField',
      'FlowRoute',
      'Grid',
      'INTEGRATED_COST_START',
      'INTEGRATED_COST_UNREACHABLE',
      'INTEGRATE_FOUND_MASK',
      'INTEGRATE_LOS_MASK',
      'INTEGRATE_TARGET_MASK',
      'INTEGRATE_WAVEFRONT_BLOCKED_MASK',
      'IntegrationField',
      'Integrator',
      'PathResult',
      'Pathfinder',
      'Portal',
      'PortalDirection',
      'PortalNode',
      'Sector',
      'bresenhamLine',
      'buildGrid',
      'clearFlag',
      'hasFlag',
      'indexToX',
      'indexToY',
      'isLineWalkable',
      'makeCacheKey',
      'makePath',
      'makeTileDelta',
      'nearestReachable',
      'pathFound',
      'pathNotFound',
      'pathOutOfBounds',
      'portalAStar',
      'reachableFrom',
      'setFlag',
      'tileDistance',
      'tileEuclidean',
      'tileToIndex',
      'toggleFlag',
      'xyToIndex',
    ]);
  });

  it('documents every export in the API reference', () => {
    const reference = readFileSync(new URL('../../../docs/API.md', import.meta.url), 'utf8');
    const undocumented = Object.keys(library).filter(name => !new RegExp(`\\b${name}\\b`).test(reference));
    expect(undocumented).toEqual([]);
  });
});
