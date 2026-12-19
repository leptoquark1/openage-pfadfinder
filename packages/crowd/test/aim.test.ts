import { describe, expect, it } from 'vitest';
import { aimAt } from '../src/guidance/aim.ts';

describe('aimAt', () => {
  it('leaves the velocity alone when the agent stands on the aim point', () => {
    const out = { x: 0.25, y: -0.5 };
    aimAt(3.5, 2.5, 3.5, 2.5, 8.5, 2.5, 2, 1, out);
    expect(out).toEqual({ x: 0.25, y: -0.5 });
  });

  it('brakes within the slow radius of the target, not of the aim point', () => {
    const out = { x: 0, y: 0 };
    aimAt(0, 0, 0.5, 0, 4, 0, 2, 1, out);
    expect(out).toEqual({ x: 2, y: 0 });
    aimAt(0, 0, 0, 3, 0, 0.5, 2, 1, out);
    expect(out).toEqual({ x: 0, y: 1 });
  });

  it('keeps full speed up to the target without a slow radius', () => {
    const out = { x: 0, y: 0 };
    aimAt(0, 0, 0.01, 0, 0.01, 0, 2, 0, out);
    expect(out).toEqual({ x: 2, y: 0 });
  });
});
