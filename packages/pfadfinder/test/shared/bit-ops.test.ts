import { describe, expect, it } from 'vitest';
import { clearFlag, hasFlag, setFlag, toggleFlag } from '../../src/shared/bit-ops.js';

describe('bit ops', () => {
  it('detects any bit of the mask', () => {
    expect(hasFlag(0b0110, 0b0100)).toBe(true);
    expect(hasFlag(0b0110, 0b1100)).toBe(true);
    expect(hasFlag(0b0110, 0b1001)).toBe(false);
  });

  it('sets and clears only the masked bits', () => {
    expect(setFlag(0b0010, 0b0110)).toBe(0b0110);
    expect(clearFlag(0b0111, 0b0110)).toBe(0b0001);
    expect(clearFlag(0b0001, 0b0110)).toBe(0b0001);
  });

  it('flips the masked bits and restores them on a second toggle', () => {
    const toggled = toggleFlag(0b0101, 0b0110);
    expect(toggled).toBe(0b0011);
    expect(toggleFlag(toggled, 0b0110)).toBe(0b0101);
  });
});
