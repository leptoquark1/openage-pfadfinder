import { describe, expect, it } from 'vitest';
import { AgentStore } from '../src/agents.ts';

describe('AgentStore', () => {
  it('keeps the id order through removals and growth', () => {
    const store = new AgentStore();
    for (let k = 0; k < 40; k++) {
      store.add(k, 0, 0.4, 1, Infinity, k % 3);
    }
    for (const id of [0, 5, 6, 39]) {
      expect(store.remove(id)).toBe(true);
    }
    expect(store.remove(5)).toBe(false);
    store.compact();
    store.compact();
    expect(store.count).toBe(36);
    for (let i = 1; i < store.count; i++) {
      expect(store.id(i)).toBeGreaterThan(store.id(i - 1));
      expect(store.x(i)).toBe(store.id(i));
      expect(store.indexOf(store.id(i))).toBe(i);
    }
    expect(store.indexOf(5)).toBe(-1);
    expect(store.group(0)).toBe(1);
    expect(store.state(0)).toBe('IDLE');
    store.clear();
    expect(store.count).toBe(0);
  });
});
