import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StepAsideReturnHome } from '../src/arrival/step-aside.ts';
import { DensityCostModel } from '../src/congestion/density-cost.ts';
import type { CrowdOptions } from '../src/simulation.ts';
import { OrcaSolver } from '../src/solvers/orca.ts';
import { nativeMath } from '../src/strict-math.ts';
import { SlotTargets } from '../src/targets/slots.ts';
import { runCorridorScenario } from './helpers.ts';

type Strategy = () => Partial<CrowdOptions>;

const STRATEGIES: Record<string, Strategy> = {
  'social force': () => ({}),
  ORCA: () => ({
    solver: new OrcaSolver(),
    targets: new SlotTargets(),
    arrival: new StepAsideReturnHome(),
    preferredModifiers: [],
    arrivalChainGap: 0,
  }),
};

function run(
  ticks: number,
  math: CrowdOptions['math'] = 'native',
  strategy: Strategy = STRATEGIES['social force']!,
): number {
  return runCorridorScenario(() => ({ ...strategy(), congestion: new DensityCostModel(), math }), ticks);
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

  for (const [name, strategy] of Object.entries(STRATEGIES)) {
    it(`does not depend on the engine math in strict mode with ${name}`, { timeout: 60_000 }, () => {
      const exact = run(2000, 'strict', strategy);
      perturbEngineMath();
      expect(run(2000, 'strict', strategy)).toBe(exact);
    });
  }

  it('depends on the engine math in native mode', { timeout: 60_000 }, () => {
    const exact = run(2000, 'native');
    perturbEngineMath();
    expect(run(2000, 'native')).not.toBe(exact);
  });

  it('keeps engine dependent math out of the sources', () => {
    const sourceDirectory = join(import.meta.dirname, '../src');
    const forbidden = new RegExp(
      `(?<![\\w$])Math\\.(${ENGINE_DEPENDENT_MATH.join('|')})\\b|[\\w)\\]]\\s*\\*\\*\\s*[\\w(]`,
    );
    const offenders = readdirSync(sourceDirectory, { recursive: true, encoding: 'utf8' })
      .filter(file => file.endsWith('.ts') && !file.endsWith('strict-math.ts'))
      .filter(file => forbidden.test(readFileSync(join(sourceDirectory, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
