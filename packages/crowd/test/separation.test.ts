import { describe, expect, it } from 'vitest';
import { fallbackDirection } from '../src/steering/fallback.ts';
import { Separation } from '../src/steering/separation.ts';
import { contextOf } from './helpers.ts';

describe('Separation', () => {
  it('pushes nearly touching agents apart, harder the closer', () => {
    const sep = new Separation();
    const push = (dx: number) => {
      const { ctx, neighborsOf } = contextOf([
        { x: 0, y: 0, r: 0.4 },
        { x: dx, y: 0, r: 0.4 },
      ]);
      const out = { x: 0, y: 0 };
      sep.accumulate(ctx, 0, neighborsOf(0), out);
      return out.x;
    };
    expect(push(1.5)).toBe(0);
    expect(push(0.9)).toBeLessThan(0);
    expect(push(0.6)).toBeLessThan(push(0.9));
    expect(push(0.0001)).toBeGreaterThanOrEqual(-16);
  });

  it('splits agents on the same spot deterministically, in opposite directions', () => {
    const { ctx, neighborsOf } = contextOf([
      { x: 1, y: 1 },
      { x: 1, y: 1 },
    ]);
    const a = { x: 0, y: 0 };
    const b = { x: 0, y: 0 };
    new Separation().accumulate(ctx, 0, neighborsOf(0), a);
    new Separation().accumulate(ctx, 1, neighborsOf(1), b);
    expect(Math.hypot(a.x, a.y)).toBeGreaterThan(0);
    expect(a.x).toBeCloseTo(-b.x);
    expect(a.y).toBeCloseTo(-b.y);
  });

  it('derives the fallback direction from the id pair only', () => {
    const d1 = fallbackDirection(3, 9, { x: 0, y: 0 });
    const d2 = fallbackDirection(9, 3, { x: 0, y: 0 });
    expect(Math.hypot(d1.x, d1.y)).toBeCloseTo(1);
    expect(d1.x).toBeCloseTo(-d2.x);
    expect(fallbackDirection(3, 9, { x: 0, y: 0 })).toEqual(d1);
  });
});
