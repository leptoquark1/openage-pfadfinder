import { describe, expect, it } from 'vitest';
import { CostField } from '../../../src/lib/core/cost-field.js';
import { Grid } from '../../../src/lib/graph/grid.js';
import { Sector } from '../../../src/lib/graph/sector.js';
import { COST_IMPASSABLE, COST_MIN } from '../../../src/shared/constants.js';
import { portalLayoutOf } from '../../helpers.js';

const SECTOR = 4;

function sectorAt(id: number, x: number, y: number): Sector {
  const field = new CostField(SECTOR);
  field.setCosts(new Uint8Array(SECTOR * SECTOR).fill(COST_MIN));
  return new Sector(id, { x, y }, field);
}

describe('Grid with fewer sectors than its size', () => {
  it('links only the sectors that exist, on the first build and on updates', () => {
    const grid = new Grid(0, { width: 2, height: 2 }, SECTOR);
    for (const sector of [sectorAt(0, 0, 0), sectorAt(1, 1, 0), sectorAt(2, 0, 1)]) {
      grid.addSector(sector);
    }
    grid.initPortals();
    grid.initPortalNodes();
    const linkedSectors = () =>
      [...grid.getPortalMap().values()].map(({ portal }) => [portal.getSector0(), portal.getSector1()]);
    expect(linkedSectors()).toEqual([
      [0, 2],
      [0, 1],
    ]);

    const initialLayout = portalLayoutOf(grid);
    const corner = { ne: SECTOR, se: SECTOR - 1 };
    expect(grid.updateCosts([{ ...corner, cost: COST_IMPASSABLE }])).toEqual(new Set([1, 0]));
    grid.updateCosts([{ ...corner, cost: COST_MIN }]);
    expect(portalLayoutOf(grid)).toEqual(initialLayout);
    expect(linkedSectors()).toHaveLength(2);
  });
});
