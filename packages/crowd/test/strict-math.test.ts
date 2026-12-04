import { describe, expect, it } from 'vitest';
import { strictCos, strictExp, strictSin } from '../src/strict-math.ts';

function samples(from: number, to: number, count: number): number[] {
  return Array.from({ length: count }, (_, k) => from + ((to - from) * k) / (count - 1));
}

describe('strictExp', () => {
  it('matches Math.exp within a few ulp', () => {
    for (const x of [...samples(-700, 700, 20_001), ...samples(-1, 1, 2001), 0, 1e-300, -1e-300]) {
      expect(Math.abs(strictExp(x) / Math.exp(x) - 1)).toBeLessThan(1e-15);
    }
  });

  it('handles the edges of the range', () => {
    expect(strictExp(0)).toBe(1);
    expect(strictExp(710)).toBe(Infinity);
    expect(strictExp(-746)).toBe(0);
    expect(strictExp(Number.NaN)).toBeNaN();
    expect(strictExp(Infinity)).toBe(Infinity);
    expect(strictExp(-Infinity)).toBe(0);
    expect(Math.abs(strictExp(709.78) / Math.exp(709.78) - 1)).toBeLessThan(1e-15);
    expect(Math.abs(strictExp(-740) - Math.exp(-740))).toBeLessThan(1e-320);
  });
});

describe('strictSin and strictCos', () => {
  it('match Math.sin and Math.cos within a few ulp', () => {
    for (const x of [...samples(-1000, 1000, 40_001), ...samples(-4, 4, 4001)]) {
      expect(Math.abs(strictSin(x) - Math.sin(x))).toBeLessThan(2e-15);
      expect(Math.abs(strictCos(x) - Math.cos(x))).toBeLessThan(2e-15);
    }
  });

  it('are NaN for infinite or missing arguments', () => {
    for (const x of [Infinity, -Infinity, Number.NaN]) {
      expect(strictSin(x)).toBeNaN();
      expect(strictCos(x)).toBeNaN();
    }
  });
});
