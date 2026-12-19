import { describe, expect, it } from 'vitest';
import { bresenhamLine } from '../../../src/lib/internal/bresenham.js';

const SIZE = 8;
const TARGET = { ne: 3, se: 3 };

function tracedCells(cornerX: number, cornerY: number): string[] {
  return bresenhamLine(TARGET, cornerX, cornerY, SIZE).map(idx => `${idx % SIZE},${Math.floor(idx / SIZE)}`);
}

describe('bresenhamLine', () => {
  it.each([
    ['left and up', 3, 2, ['2,1', '2,0']],
    ['left and down', 3, 5, ['2,5', '2,6', '2,7', '1,7']],
    ['right and up', 5, 3, ['5,2', '6,2', '7,2']],
    ['right and down', 4, 5, ['4,5', '4,6', '4,7', '5,7']],
  ])('traces %s from the corner to the field edge', (_direction, cornerX, cornerY, expected) => {
    expect(tracedCells(cornerX, cornerY)).toEqual(expected);
  });

  it.each([
    ['left', 0, 2],
    ['top', 2, 0],
    ['right', SIZE, 5],
    ['bottom', 5, SIZE],
  ])('traces nothing from a corner on the %s edge of the field', (_edge, cornerX, cornerY) => {
    expect(tracedCells(cornerX, cornerY)).toEqual([]);
  });
});
