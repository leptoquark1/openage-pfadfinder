import { describe, expect, it } from 'vitest';
import { drawSearchReveal } from '../src/guide/canvas/reveals.js';
import { INK } from '../src/guide/canvas/ink.js';
import { SCENARIOS } from '../src/guide/scenarios.js';
import { buildTimeline } from '../src/guide/story/timeline.js';

const { model } = buildTimeline(SCENARIOS[0]!);
const search = model.search!;

function draw(seconds: number) {
  const calls: Record<string, number> = {};
  const fills: string[] = [];
  const state: Record<string, unknown> = { globalAlpha: 1 };
  const ctx = new Proxy(state, {
    get: (target, key: string) => {
      if (key in target) {
        return target[key];
      }
      return () => {
        calls[key] = (calls[key] ?? 0) + 1;
        if (key === 'fill') {
          fills.push(String(target.fillStyle));
        }
        return undefined;
      };
    },
  }) as unknown as CanvasRenderingContext2D;
  drawSearchReveal(ctx, model, { s: 30, ox: 0, oy: 0 }, seconds);
  return { calls, fills, state };
}

const firstSeen = new Map<number, number>();
search.events.forEach((event, i) => {
  for (const state of event.states) {
    if (!firstSeen.has(state.id)) {
      firstSeen.set(state.id, i);
    }
  }
});
const finalPrev = new Map((search.events.at(-1)?.states ?? []).map(state => [state.id, state.prev]));
const treeLinks = [...firstSeen.keys()].filter(id => (finalPrev.get(id) ?? null) !== null).length;
const chainSegments = search.chain.length + (search.found ? 1 : 0);

describe('drawSearchReveal', () => {
  it('draws only gates and links before the search starts', () => {
    const { calls, fills, state } = draw(0);
    expect(calls.lineTo).toBe(model.portals.size + model.graphEdges.length);
    expect(calls.stroke).toBe(model.portals.size + 2);
    expect(fills).toHaveLength(model.portals.size);
    expect(new Set(fills)).toEqual(new Set(['#2A3138']));
    expect(state.globalAlpha).toBe(1);
  });

  it('grows the reached tree and settles on the chain once the search finishes', () => {
    const { calls, fills, state } = draw(10);
    expect(calls.lineTo).toBe(model.portals.size + model.graphEdges.length + treeLinks + chainSegments);
    expect(calls.stroke).toBe(model.portals.size + 3);
    expect(fills).toHaveLength(model.portals.size + new Set(search.chain).size);
    expect(fills.filter(fill => fill === INK.chain)).toHaveLength(new Set(search.chain).size);
    expect(state.globalAlpha).toBe(1);
  });
});
