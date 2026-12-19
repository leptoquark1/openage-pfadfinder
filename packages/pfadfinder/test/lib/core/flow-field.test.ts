import { describe, expect, it } from 'vitest';
import { FlowField } from '../../../src/lib/core/flow-field.js';
import { IntegrationField } from '../../../src/lib/core/integration-field.js';
import {
  FLOW_INIT,
  FLOW_LOS_MASK,
  FLOW_PATHABLE_MASK,
  FLOW_TARGET_MASK,
  INTEGRATE_FOUND_MASK,
  INTEGRATE_LOS_MASK,
  INTEGRATE_TARGET_MASK,
  INTEGRATE_WAVEFRONT_BLOCKED_MASK,
  INTEGRATED_COST_UNREACHABLE,
} from '../../../src/shared/constants.js';
import { FlowDir } from '../../../src/shared/types.js';

const WALL = INTEGRATED_COST_UNREACHABLE;
const CENTER = 4;

function integrationOf(costs: readonly number[]): IntegrationField {
  const field = new IntegrationField(Math.sqrt(costs.length));
  field.getCosts().set(costs);
  return field;
}

function flowOf(costs: readonly number[]): FlowField {
  const flow = new FlowField(Math.sqrt(costs.length));
  flow.build(integrationOf(costs));
  return flow;
}

describe('FlowField.build', () => {
  it.each([
    ['NORTH', 1],
    ['EAST', 5],
    ['SOUTH', 7],
    ['WEST', 3],
    ['NORTH_EAST', 2],
    ['SOUTH_EAST', 8],
    ['SOUTH_WEST', 6],
    ['NORTH_WEST', 0],
  ] as const)('points %s to the cheapest neighbor', (name, cheapestIdx) => {
    const costs = new Array(9).fill(9);
    costs[cheapestIdx] = 1;

    expect(flowOf(costs).getCell(CENTER)).toBe(FLOW_PATHABLE_MASK | FlowDir[name]);
  });

  it('breaks ties in the order N, E, S, W, NE, SE, SW, NW', () => {
    const neighborsInTieOrder = [
      [1, FlowDir.NORTH],
      [5, FlowDir.EAST],
      [7, FlowDir.SOUTH],
      [3, FlowDir.WEST],
      [2, FlowDir.NORTH_EAST],
      [8, FlowDir.SOUTH_EAST],
      [6, FlowDir.SOUTH_WEST],
      [0, FlowDir.NORTH_WEST],
    ] as const;
    const costs = new Array(9).fill(1);

    for (const [idx, dir] of neighborsInTieOrder) {
      expect(flowOf(costs).getDir(CENTER)).toBe(dir);
      costs[idx] = 9;
    }
  });

  it.each([
    ['north east', 2, [1, 5]],
    ['south east', 8, [7, 5]],
    ['south west', 6, [7, 3]],
    ['north west', 0, [1, 3]],
  ] as const)('does not cut the corner of a wall to the %s', (_, diagonalIdx, cardinals) => {
    for (const wallIdx of cardinals) {
      const costs = new Array(9).fill(9);
      costs[diagonalIdx] = 1;
      const open = flowOf(costs).getDir(CENTER);
      costs[wallIdx] = WALL;

      expect(flowOf(costs).getDir(CENTER)).not.toBe(open);
    }
  });

  it('does not look across the edge of the field', () => {
    expect(flowOf([9, 9, 1, 8, 9, 9, 9, 9, 9]).getDir(3)).toBe(FlowDir.NORTH);
    expect(flowOf([9, 9, 9, 9, 9, 8, 1, 9, 9]).getDir(5)).toBe(FlowDir.NORTH);
  });

  it('keeps the direction of a cell without a reachable neighbor', () => {
    const integration = integrationOf([WALL, WALL, WALL, WALL, 3, WALL, WALL, WALL, WALL]);
    const flow = new FlowField(3);
    flow.getCells()[CENTER] = FlowDir.SOUTH_WEST;
    flow.build(integration);

    expect(flow.getCell(CENTER)).toBe(FLOW_PATHABLE_MASK | FlowDir.SOUTH_WEST);
  });

  it('takes over only the line-of-sight and target flags', () => {
    const integration = integrationOf([0, 1, WALL, 2]);
    integration
      .getFlagsArray()
      .set([
        INTEGRATE_TARGET_MASK | INTEGRATE_LOS_MASK | INTEGRATE_FOUND_MASK,
        INTEGRATE_LOS_MASK | INTEGRATE_WAVEFRONT_BLOCKED_MASK,
        INTEGRATE_LOS_MASK,
        0,
      ]);
    const flow = new FlowField(2);
    flow.build(integration);

    expect([...flow.getCells()]).toEqual([
      FLOW_PATHABLE_MASK | FLOW_TARGET_MASK | FLOW_LOS_MASK,
      FLOW_PATHABLE_MASK | FLOW_LOS_MASK | FlowDir.WEST,
      FLOW_INIT,
      FLOW_PATHABLE_MASK | FlowDir.NORTH,
    ]);
  });

  it('is what constructorFromIntegration() runs', () => {
    const costs = [0, 1, 2, 1, 2, 3, 2, 3, 4];
    const flow = new FlowField(3);
    flow.constructorFromIntegration(integrationOf(costs));

    expect(flow.getCells()).toEqual(flowOf(costs).getCells());
  });
});

describe('FlowField.resetDynamicFlags', () => {
  it('clears the line-of-sight marks and keeps the rest', () => {
    const flow = new FlowField(2);
    flow.getCells().set([0xff, FLOW_LOS_MASK, FLOW_PATHABLE_MASK | FlowDir.WEST, FLOW_INIT]);
    flow.resetDynamicFlags();

    expect([...flow.getCells()]).toEqual([
      0xff & ~FLOW_LOS_MASK,
      FLOW_INIT,
      FLOW_PATHABLE_MASK | FlowDir.WEST,
      FLOW_INIT,
    ]);
  });
});
