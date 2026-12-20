import { describe, expect, it } from 'vitest';
import { groupNote, modeForScene, scatterHint, statusText } from '../src/sceneUi.js';
import type { CrowdGroup } from '../src/world/scene.js';

const stats = { mobs: 0, obstacles: 0, blocked: 0, hasTarget: false };

const group = {
  id: 0,
  name: 'Crossing',
  color: '#4FD1C5',
  start: { ne: 0, se: 0 },
  goal: { ne: 23, se: 15 },
  count: 10,
  speed: 2,
  speedVariance: 0.1,
  delay: 0,
  total: 10,
  arrived: 10,
  stuck: 0,
  finishedAt: null as number | null,
  released: true,
} satisfies CrowdGroup;

describe('scene interface rules', () => {
  it('swaps only the modes the other scene does not offer', () => {
    expect(modeForScene('mob', 'crowds')).toBe('start');
    expect(modeForScene('start', 'sandbox')).toBe('target');
    expect(modeForScene('mob', 'sandbox')).toBe('mob');
    expect(modeForScene('obstacle', 'crowds')).toBe('obstacle');
    expect(modeForScene(null, 'crowds')).toBeNull();
  });

  it('explains why scattering is unavailable', () => {
    expect(scatterHint('crowds', { ...stats, hasTarget: true })).toContain('no effect');
    expect(scatterHint('sandbox', stats)).toContain('Place a target first');
    expect(scatterHint('sandbox', { ...stats, hasTarget: true })).toBeNull();
  });

  it('reports a missing target before blocked mobs, and nothing in the crowd scene', () => {
    expect(statusText('sandbox', stats, 'target')).toBe('');
    expect(statusText('sandbox', stats, 'mob')).toBe('no target set');
    expect(statusText('sandbox', { ...stats, mobs: 2, blocked: 1 }, null)).toBe('no target set');
    expect(statusText('sandbox', { ...stats, mobs: 2, blocked: 1, hasTarget: true }, null)).toBe(
      '1 mob(s) without a path',
    );
    expect(statusText('crowds', { ...stats, mobs: 2, blocked: 1 }, 'mob')).toBe('');
  });

  it('notes a finished time first, then the stuck count, then nothing', () => {
    expect(groupNote({ ...group, finishedAt: 12.34 })).toBe('12.3 s');
    expect(groupNote({ ...group, finishedAt: 7, stuck: 3 })).toBe('7.0 s');
    expect(groupNote({ ...group, stuck: 3 })).toBe('3 stuck');
    expect(groupNote(group)).toBe('');
  });
});
