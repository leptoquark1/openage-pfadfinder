import { describe, expect, it } from 'vitest';
import {
  cursorStyle,
  isPaintMode,
  isSameStats,
  previewHint,
  snapsToCell,
  type Preview,
} from '../src/components/canvasPreview.js';
import type { MovingObstacle } from '../src/world/world.js';

const basePreview: Preview = {
  mode: 'mob',
  x: 0,
  y: 0,
  valid: true,
  eraseCandidate: null,
  patrolAnchor: null,
};

const cellCandidate = { ne: 1, se: 2 };

const obstacleCandidate: MovingObstacle = {
  x: 32,
  y: 32,
  angle: 0,
  speed: 0,
  size: 16,
  patrol: null,
  headingToB: false,
};

describe('previewHint', () => {
  it('hides the hint when placement fails and nothing can be erased', () => {
    expect(previewHint({ ...basePreview, valid: false }, false)).toBeNull();
  });

  it('describes terrain painting and erasing', () => {
    expect(previewHint({ ...basePreview, mode: 'forest' }, false)).toBe('Paint forest, cost 5');
    expect(previewHint({ ...basePreview, mode: 'forest', valid: false, eraseCandidate: cellCandidate }, false)).toBe(
      'Right-click to erase forest',
    );
  });

  it('names the goal for targets in crowd scenes', () => {
    expect(previewHint({ ...basePreview, mode: 'target' }, true)).toBe('Set the goal');
    expect(previewHint({ ...basePreview, mode: 'target' }, false)).toBe('Set target');
  });

  it('names the patrol endpoint while an anchor is pending', () => {
    expect(previewHint({ ...basePreview, mode: 'patrolObstacle', patrolAnchor: { x: 0, y: 0 } }, false)).toBe(
      'Set the patrol end',
    );
    expect(previewHint({ ...basePreview, mode: 'patrolObstacle' }, false)).toBe('Set patrol start');
  });

  it('uses the placement wording for objects and removal wording for candidates', () => {
    expect(previewHint({ ...basePreview, mode: 'movingObstacle' }, false)).toBe('Place tramp');
    expect(previewHint({ ...basePreview, eraseCandidate: obstacleCandidate }, false)).toBe('Remove mob');
  });
});

describe('preview helpers', () => {
  it('treats only painting modes as paint modes', () => {
    expect(isPaintMode('obstacle')).toBe(true);
    expect(isPaintMode('forest')).toBe(true);
    expect(isPaintMode('mob')).toBe(false);
    expect(isPaintMode(null)).toBe(false);
  });

  it('snaps cell modes and cell candidates to the grid', () => {
    expect(snapsToCell({ ...basePreview, mode: 'target' })).toBe(true);
    expect(snapsToCell({ ...basePreview, mode: 'forest' })).toBe(true);
    expect(snapsToCell({ ...basePreview, eraseCandidate: cellCandidate })).toBe(true);
    expect(snapsToCell(basePreview)).toBe(false);
    expect(snapsToCell({ ...basePreview, eraseCandidate: obstacleCandidate })).toBe(false);
  });

  it('switches the cursor by erase candidate and validity', () => {
    expect(cursorStyle(null)).toContain('url(');
    expect(cursorStyle({ ...basePreview, eraseCandidate: cellCandidate })).toBe('pointer');
    expect(cursorStyle({ ...basePreview, valid: false })).toBe('not-allowed');
    expect(cursorStyle(basePreview)).toContain('url(');
  });

  it('compares stats by value', () => {
    const stats = { mobs: 1, obstacles: 2, blocked: 0, hasTarget: true };
    expect(isSameStats(stats, { ...stats })).toBe(true);
    expect(isSameStats(stats, { ...stats, mobs: 2 })).toBe(false);
    expect(isSameStats(stats, { ...stats, hasTarget: false })).toBe(false);
  });
});
