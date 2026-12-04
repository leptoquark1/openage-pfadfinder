import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DensityCostModel } from '../src/congestion/density-cost.ts';
import type { CrowdOptions } from '../src/simulation.ts';
import { nativeMath } from '../src/strict-math.ts';
import { simulation, worldFromRows } from './helpers.ts';

function run(ticks: number, math: CrowdOptions['math'] = 'native'): number {
  const rows = ['################################'];
  for (let y = 0; y < 14; y++) {
    rows.push(y === 6 ? '#...............#..............#' : '#..............................#');
  }
  rows.push('################################');
  const sim = simulation(worldFromRows(rows, 8), { congestion: new DensityCostModel(), math });
  let seed = 99;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const ids: number[] = [];
  for (let k = 0; k < 40; k++) {
    const east = k % 2 === 0;
    ids.push(
      sim.addAgent({
        position: { x: east ? 2 + rnd() * 6 : 24 + rnd() * 6, y: 2 + rnd() * 12 },
        radius: 0.35,
        maxSpeed: 1 + rnd(),
        group: east ? 0 : 1,
        goal: { ne: east ? 29 : 2, se: 1 + Math.floor(rnd() * 13) },
      }),
    );
  }
  for (let t = 0; t < ticks; t++) {
    sim.step();
    for (const id of ids) {
      if (sim.getState(id) === 'ARRIVED') {
        const p = sim.getPosition(id);
        sim.setGoal(id, { ne: p.x < 16 ? 29 : 2, se: Math.floor(p.y) });
      }
    }
    if (t === Math.floor(ticks / 2)) {
      sim.applyTerrain([{ ne: 16, se: 10, cost: 255 }]);
    }
  }
  return sim.stateHash();
}

describe('determinism', () => {
  it('gives identical states for identical runs', { timeout: 60_000 }, () => {
    const a = run(10_000);
    const b = run(10_000);
    expect(a).toBe(b);
    expect(run(300)).not.toBe(a);
  });
});

const ENGINE_DEPENDENT_MATH = ['exp', 'cos', 'sin', 'tan', 'atan', 'atan2', 'hypot', 'pow', 'log', 'random'] as const;

function perturbEngineMath(): void {
  for (const name of ENGINE_DEPENDENT_MATH) {
    const original = Math[name] as (...args: number[]) => number;
    vi.spyOn(Math, name).mockImplementation((...args: number[]) => original(...args) * (1 + 1e-12));
  }
  for (const name of ['exp', 'cos', 'sin'] as const) {
    const original = nativeMath[name];
    vi.spyOn(nativeMath, name).mockImplementation(x => original(x) * (1 + 1e-12));
  }
}

describe('lockstep across engines', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not depend on the engine math in strict mode', { timeout: 60_000 }, () => {
    const exact = run(2000, 'strict');
    perturbEngineMath();
    expect(run(2000, 'strict')).toBe(exact);
  });

  it('depends on the engine math in native mode', { timeout: 60_000 }, () => {
    const exact = run(2000, 'native');
    perturbEngineMath();
    expect(run(2000, 'native')).not.toBe(exact);
  });

  it('keeps engine dependent math out of the sources', () => {
    const sourceDirectory = join(import.meta.dirname, '../src');
    const forbidden = new RegExp(`(?<![\\w$])Math\\.(${ENGINE_DEPENDENT_MATH.join('|')})\\b`);
    const offenders = readdirSync(sourceDirectory, { recursive: true, encoding: 'utf8' })
      .filter(file => file.endsWith('.ts') && !file.endsWith('strict-math.ts'))
      .filter(file => forbidden.test(readFileSync(join(sourceDirectory, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
