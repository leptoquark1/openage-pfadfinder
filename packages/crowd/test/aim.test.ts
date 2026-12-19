import { describe, expect, it } from 'vitest';
import { aimAt } from '../src/guidance/aim.ts';
import type { Vec2 } from '../src/vec2.ts';
import { contextOf } from './helpers.ts';

function agentWithTarget(position: Vec2, target: Vec2) {
  const { store } = contextOf([position]);
  store.tgtX[0] = target.x;
  store.tgtY[0] = target.y;
  return store;
}

describe('aimAt', () => {
  it('leaves the velocity alone when the agent stands on the aim point', () => {
    const out = { x: 0.25, y: -0.5 };
    aimAt(agentWithTarget({ x: 3.5, y: 2.5 }, { x: 8.5, y: 2.5 }), 0, 3.5, 2.5, 1, out);
    expect(out).toEqual({ x: 0.25, y: -0.5 });
  });

  it('brakes within the slow radius of the target, not of the aim point', () => {
    const out = { x: 0, y: 0 };
    aimAt(agentWithTarget({ x: 0, y: 0 }, { x: 4, y: 0 }), 0, 0.5, 0, 1, out);
    expect(out).toEqual({ x: 2, y: 0 });
    aimAt(agentWithTarget({ x: 0, y: 0 }, { x: 0, y: 0.5 }), 0, 0, 3, 1, out);
    expect(out).toEqual({ x: 0, y: 1 });
  });

  it('keeps full speed up to the target without a slow radius', () => {
    const out = { x: 0, y: 0 };
    aimAt(agentWithTarget({ x: 0, y: 0 }, { x: 0.01, y: 0 }), 0, 0.01, 0, 0, out);
    expect(out).toEqual({ x: 2, y: 0 });
  });
});
