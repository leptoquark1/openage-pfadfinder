import { describe, expect, it } from 'vitest';
import { INK } from '../src/guide/canvas/ink.js';
import { drawGraph } from '../src/guide/canvas/layers/search.js';
import { SCENARIOS } from '../src/guide/scenarios.js';
import type { Scene } from '../src/guide/story/scene.js';
import { buildTimeline } from '../src/guide/story/timeline.js';
import { COLORS } from '../src/theme.js';

const { model, steps } = buildTimeline(SCENARIOS[0]!);
const search = model.search!;
const base: Scene = { ...steps[0]!.scene, graph: 1, astar: 0, chain: 0, reach: 0 };

function draw(scene: Partial<Scene>) {
  const fills: string[] = [];
  const texts: string[] = [];
  const state: Record<string, unknown> = { globalAlpha: 1 };
  const ctx = new Proxy(state, {
    get: (target, key: string) => {
      if (key in target) {
        return target[key];
      }
      return (...args: unknown[]) => {
        if (key === 'fill') {
          fills.push(String(target.fillStyle));
        }
        if (key === 'fillText') {
          texts.push(String(args[0]));
        }
        return key === 'measureText' ? { width: 10 } : undefined;
      };
    },
  }) as unknown as CanvasRenderingContext2D;
  drawGraph(ctx, model, { ...base, ...scene }, { s: 30, ox: 0, oy: 0 }, 0, null);
  const count = (color: string) => fills.filter(fill => fill === color).length;
  return { count, scores: texts.filter(text => text.startsWith('f ')) };
}

describe('guide search graph', () => {
  it('fills every gate with the portal color before the search', () => {
    expect(draw({}).count(INK.portal)).toBe(model.portals.size);
  });

  it('colors closed and open gates and scores only the open ones', () => {
    const applied = search.events.length;
    const { states } = search.events[applied - 1]!;
    const closed = states.filter(state => state.closed).length;
    const drawn = draw({ astar: applied });
    expect(drawn.count(INK.closed)).toBe(closed);
    expect(drawn.count(COLORS.bg)).toBe(states.length - closed);
    expect(drawn.scores).toHaveLength(states.length - closed);
  });

  it('colors the found chain and hides the scores once the chain is drawn', () => {
    const drawn = draw({ astar: search.events.length, chain: 1 });
    expect(drawn.count(INK.chain)).toBe(new Set(search.chain).size);
    expect(drawn.scores).toEqual([]);
  });

  it('draws nothing without a graph and without a search', () => {
    expect(draw({ graph: 0 }).count(INK.portal)).toBe(0);
  });
});
