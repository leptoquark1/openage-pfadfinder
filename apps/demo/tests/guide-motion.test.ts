import { describe, expect, it } from 'vitest';
import {
  type CameraPose,
  glideTowards,
  holdsMargins,
  isTransitionOver,
  outgoingOpacity,
  type SlideTransition,
} from '../src/guide/canvas/motion.js';
import { buildModel } from '../src/guide/model/model.js';
import { SCENARIOS } from '../src/guide/scenarios.js';
import { SCENE_FADE_MS, SCENE_HANDOVER_HOLD_MS, SCENE_HANDOVER_MS } from '../src/guide/tour.js';

const START = 1000;
const dissolve: SlideTransition = { start: START, handover: null };
const handover: SlideTransition = {
  start: START,
  handover: { model: buildModel(SCENARIOS[0]!), revealStart: 0 },
};

describe('guide camera glide', () => {
  const from: CameraPose = {
    camera: { x: 0, y: 0, w: 10, h: 10 },
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  const goal: CameraPose = {
    camera: { x: 8, y: 4, w: 20, h: 30 },
    margins: { top: 10, right: 20, bottom: 30, left: 40 },
  };

  it('stays put without elapsed time and settles on the goal', () => {
    expect(glideTowards(from, goal, 0, false)).toEqual(from);
    expect(glideTowards(from, goal, Number.POSITIVE_INFINITY, false)).toEqual(goal);
  });

  it('covers the same distance in one long frame as in two short ones', () => {
    const once = glideTowards(from, goal, 100, false);
    const twice = glideTowards(glideTowards(from, goal, 50, false), goal, 50, false);
    expect(twice.camera.x).toBeCloseTo(once.camera.x);
    expect(twice.margins.left).toBeCloseTo(once.margins.left);
  });

  it('moves only the camera while the margins are held', () => {
    const held = glideTowards(from, goal, 100, true);
    expect(held.margins).toEqual(from.margins);
    expect(held.camera.x).toBeGreaterThan(from.camera.x);
  });
});

describe('guide slide transition', () => {
  it.each([
    ['dissolve', dissolve, SCENE_FADE_MS],
    ['handover', handover, SCENE_HANDOVER_MS],
  ])('fades the old scene out over the whole %s', (_, transition, duration) => {
    expect(outgoingOpacity(transition, START)).toBe(1);
    expect(outgoingOpacity(transition, START + duration / 2)).toBe(0.5);
    expect(outgoingOpacity(transition, START + duration)).toBe(0);
    expect(isTransitionOver(transition, START + duration - 1)).toBe(false);
    expect(isTransitionOver(transition, START + duration)).toBe(true);
  });

  it('holds the margins only at the start of a handover', () => {
    expect(holdsMargins(handover, START)).toBe(true);
    expect(holdsMargins(handover, START + SCENE_HANDOVER_HOLD_MS)).toBe(false);
    expect(holdsMargins(dissolve, START)).toBe(false);
    expect(holdsMargins(null, START)).toBe(false);
  });
});
