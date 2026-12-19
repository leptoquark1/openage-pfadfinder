import { describe, expect, it } from 'vitest';
import { modeForScene, scatterHint, statusText } from '../src/sceneUi.js';

const stats = { mobs: 0, obstacles: 0, blocked: 0, hasTarget: false };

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
});
