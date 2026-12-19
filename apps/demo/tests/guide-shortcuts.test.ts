import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shortcutAction } from '../src/guide/hooks.js';
import { Player } from '../src/guide/player.js';

const seekChapter = vi.fn();
let player: Player;

const press = (key: string, shiftKey = false) => shortcutAction({ key, shiftKey }, player, seekChapter)?.();

beforeEach(() => {
  seekChapter.mockClear();
  player = new Player();
  player.load([1, 1, 1, 1], 1);
});

describe('guide shortcuts', () => {
  it('moves by chapter with Shift', () => {
    press('ArrowRight', true);
    press('ArrowLeft', true);
    expect(seekChapter.mock.calls).toEqual([[1], [-1]]);
  });

  it.each([
    [' ', 'stepForward'],
    ['ArrowRight', 'stepForward'],
    ['ArrowLeft', 'stepBack'],
  ] as const)('moves by step with %j', (key, method) => {
    const step = vi.spyOn(player, method);
    press(key);
    expect(step).toHaveBeenCalledOnce();
    expect(seekChapter).not.toHaveBeenCalled();
  });

  it('jumps to both ends', () => {
    press('End');
    expect(player.index).toBe(player.last);
    press('Home');
    expect(player.index).toBe(0);
  });

  it('leaves other keys alone', () => {
    expect(shortcutAction({ key: 'a', shiftKey: false }, player, seekChapter)).toBeNull();
  });
});
