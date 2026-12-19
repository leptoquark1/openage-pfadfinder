import { describe, expect, it } from 'vitest';
import {
  indexToX,
  indexToY,
  makeTileDelta,
  tileDistance,
  tileEuclidean,
  tileToIndex,
  xyToIndex,
} from '../../src/shared/coordinates.js';

describe('coordinates', () => {
  it('converts between row-major indices and positions', () => {
    const size = 10;
    const idx = xyToIndex(3, 7, size);
    expect(idx).toBe(73);
    expect(tileToIndex(makeTileDelta(3, 7), size)).toBe(idx);
    expect(indexToX(idx, size)).toBe(3);
    expect(indexToY(idx, size)).toBe(7);
  });

  it('measures the Manhattan and the Euclidean distance in either direction', () => {
    const a = makeTileDelta(5, -1);
    const b = makeTileDelta(2, 3);
    expect(tileDistance(a, b)).toBe(7);
    expect(tileDistance(b, a)).toBe(7);
    expect(tileEuclidean(a, b)).toBe(5);
    expect(tileEuclidean(b, a)).toBe(5);
  });
});
