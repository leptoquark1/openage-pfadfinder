import { describe, expect, it } from 'vitest';
import { DensityCostModel } from '../src/congestion/density-cost.ts';
import { PathGuidance } from '../src/guidance/path.ts';
import { crowdPresets } from '../src/presets.ts';
import type { CrowdOptions } from '../src/simulation.ts';
import { runCorridorScenario, type World } from './helpers.ts';

const TICKS = 1200;

const PINNED_STATE_HASHES: Record<string, number> = {
  'native / flow / congestion': 3790883197,
  'native / flow / free': 2323268020,
  'native / path / congestion': 3223400799,
  'native / path / free': 1488530721,
  'strict / flow / congestion': 533018115,
  'strict / flow / free': 1187642066,
  'strict / path / congestion': 3421652357,
  'strict / path / free': 3782885845,
};

function optionsFor(name: string): (world: World) => Partial<CrowdOptions> {
  const [math, guidance, congestion] = name.split(' / ') as ['native' | 'strict', 'flow' | 'path', string];
  return world => ({
    math,
    ...(guidance === 'path' && { guidance: new PathGuidance(world.pathfinder, 0) }),
    congestion: congestion === 'congestion' ? new DensityCostModel() : null,
  });
}

const CONFIGURATIONS = ['native', 'strict'].flatMap(math =>
  ['flow', 'path'].flatMap(guidance =>
    ['congestion', 'free'].map(congestion => `${math} / ${guidance} / ${congestion}`),
  ),
);

describe('default strategies', () => {
  it('equal the social force preset', { timeout: 60_000 }, () => {
    expect(runCorridorScenario(crowdPresets.socialForce, TICKS)).toBe(PINNED_STATE_HASHES['native / flow / free']);
  });

  for (const name of CONFIGURATIONS) {
    it(`keep the pinned state hash with ${name}`, { timeout: 60_000 }, () => {
      expect(runCorridorScenario(optionsFor(name), TICKS)).toBe(PINNED_STATE_HASHES[name]);
    });
  }
});
