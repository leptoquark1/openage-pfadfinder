import { describe, expect, it } from 'vitest';
import { AgentStore } from '../src/agents.ts';
import { SnapshotReader, SnapshotWriter } from '../src/snapshot.ts';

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

  it('keeps every field through growth, removal and a snapshot', () => {
    type Values = Float64Array | Int32Array | Uint8Array;
    const fieldsOf = (store: AgentStore) =>
      Object.entries(store).filter((entry): entry is [string, Values] => ArrayBuffer.isView(entry[1]));
    const perAgent = (store: AgentStore) =>
      Object.fromEntries(fieldsOf(store).map(([name, values]) => [name, [...values.subarray(0, store.count)]]));

    const store = new AgentStore();
    const add = () => store.add(0, 0, 0.4, 1, 1, 0);
    for (let i = 0; i < 16; i++) {
      add();
    }
    fieldsOf(store).forEach(([name, values], field) => {
      if (name !== 'ids' && name !== 'alive') {
        values.set(values.map((_, i) => 1 + field + i));
      }
    });
    const before = perAgent(store);

    add();
    store.remove(16);
    store.remove(3);
    store.compact();
    const expected = Object.fromEntries(
      Object.entries(before).map(([name, values]) => [name, values.filter((_, i) => i !== 3)]),
    );
    expect(Object.keys(expected)).toHaveLength(22);
    expect(perAgent(store)).toEqual(expected);

    const writer = new SnapshotWriter();
    store.saveState(writer);
    const restored = new AgentStore();
    restored.loadState(new SnapshotReader(writer.finish()));
    expect(perAgent(restored)).toEqual(expected);
    expect(restored.indexOf(15)).toBe(14);
    expect(restored.indexOf(3)).toBe(-1);
  });
});
