import { COST_IMPASSABLE, COST_MIN, Grid } from '@leptoquark1/openage-pfadfinder';
import { describe, expect, it } from 'vitest';
import { GridNavigation } from '../src/navigation.ts';
import { openWorld } from './helpers.ts';

describe('GridNavigation', () => {
  it('treats cells outside the map as walls without a sector', () => {
    const nav = new GridNavigation(openWorld(16, 8).grid);
    for (const [ne, se] of [
      [-1, 0],
      [0, -1],
      [16, 0],
      [0, 8],
    ] as const) {
      expect(nav.cost(ne, se)).toBe(COST_IMPASSABLE);
      expect(nav.isBlocked(ne, se)).toBe(true);
      expect(nav.sectorObjectAt(ne, se)).toBeUndefined();
      expect(nav.sectorAt(ne, se)).toBe(-1);
    }
  });

  it('treats a sector missing from the grid as a wall', () => {
    const sectors = openWorld(8, 8).grid.getSectors();
    const nav = new GridNavigation(new Grid(0, { width: 2, height: 1 }, sectors));
    expect(nav.width).toBe(16);
    expect(nav.cost(7, 0)).toBe(COST_MIN);
    expect(nav.sectorAt(7, 0)).toBe(0);
    expect(nav.cost(8, 0)).toBe(COST_IMPASSABLE);
    expect(nav.sectorAt(8, 0)).toBe(-1);
    expect(nav.allSectors()).toEqual([sectors[0], undefined]);
  });

  it('lists all sectors row by row', () => {
    const { grid } = openWorld(16, 24);
    const nav = new GridNavigation(grid);
    expect(nav.allSectors().map(sector => sector?.getPosition())).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
    ]);
    expect(nav.sectorObjectAt(9, 17)).toBe(nav.allSectors()[5]);
  });
});
