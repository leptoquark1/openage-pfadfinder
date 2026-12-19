import { describe, expect, it } from 'vitest';
import { glidePreview, placeHint } from '../src/components/canvasPointer.js';

describe('canvas preview glide', () => {
  const from = { x: 0, y: 32 };
  const cell = { x: 64, y: 96 };

  it('starts on the cell and stays put without elapsed time', () => {
    expect(glidePreview(null, cell, 16, false)).toEqual(cell);
    expect(glidePreview(from, cell, 0, false)).toEqual(from);
  });

  it('covers the same distance in one long frame as in two short ones', () => {
    const once = glidePreview(from, cell, 32, false);
    const twice = glidePreview(glidePreview(from, cell, 16, false), cell, 16, false);
    expect(once.x).toBeGreaterThan(from.x);
    expect(once.x).toBeLessThan(cell.x);
    expect(twice.x).toBeCloseTo(once.x);
    expect(twice.y).toBeCloseTo(once.y);
  });

  it('jumps to the cell with reduced motion', () => {
    expect(glidePreview(from, cell, 0, true)).toEqual(cell);
  });
});

describe('canvas hint placement', () => {
  const hint = { width: 100, height: 30 };
  const canvas = { width: 800, height: 600 };
  const center = { x: 400, y: 300 };

  it('takes the preferred side when both sides have room', () => {
    expect(placeHint(center, hint, canvas, { above: true, left: true })).toEqual({
      vertical: 'above',
      horizontal: 'left',
      transform: 'translate(calc(415px - 100%), calc(280px - 100%))',
    });
    expect(placeHint(center, hint, canvas, { above: false, left: false })).toEqual({
      vertical: 'below',
      horizontal: 'right',
      transform: 'translate(385px, 320px)',
    });
  });

  it('switches sides at the edges of the canvas', () => {
    expect(placeHint({ x: 10, y: 10 }, hint, canvas, { above: true, left: true })).toMatchObject({
      vertical: 'below',
      horizontal: 'right',
    });
    expect(placeHint({ x: 790, y: 590 }, hint, canvas, { above: false, left: false })).toMatchObject({
      vertical: 'above',
      horizontal: 'left',
    });
  });

  it('keeps the preferred side when neither side has room', () => {
    const tiny = { width: 50, height: 20 };
    const pointer = { x: 25, y: 10 };
    expect(placeHint(pointer, hint, tiny, { above: true, left: true })).toMatchObject({
      vertical: 'above',
      horizontal: 'left',
    });
    expect(placeHint(pointer, hint, tiny, { above: false, left: false })).toMatchObject({
      vertical: 'below',
      horizontal: 'right',
    });
  });
});
