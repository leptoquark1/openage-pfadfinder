import type { PortalCosts } from '@leptoquark1/openage-pfadfinder';
import { describe, expect, it } from 'vitest';
import { DensityCostModel } from '../src/congestion/density-cost.ts';
import { CrowdSimulation } from '../src/simulation.ts';
import { SnapshotError } from '../src/snapshot.ts';
import { simulation, type World, worldFromRows } from './helpers.ts';

const WALL_X = 12;
const TIMESTEP = 1 / 20;
const GAPS_IN_DIFFERENT_SECTORS = Array.from(
  { length: 16 },
  (_, y) => `${'.'.repeat(WALL_X)}${y === 4 || y === 11 ? '.' : '#'}${'.'.repeat(11)}`,
);

const worldWithTwoGaps = (portalCosts: PortalCosts): World =>
  worldFromRows(GAPS_IN_DIFFERENT_SECTORS, 8, { portalCosts });

function crowdBeforeUpperGap(world: World): CrowdSimulation {
  const sim = simulation(world, { congestion: new DensityCostModel() });
  for (let a = 0; a < 40; a++) {
    const id = sim.addAgent({
      position: { x: 1.5 + (a % 8) * 0.8, y: 2.5 + Math.floor(a / 8) * 0.8 },
      radius: 0.35,
      maxSpeed: 2,
    });
    sim.setGoal(id, { ne: 21, se: 4 });
  }
  return sim;
}

function wallCrossingsPerGap(sim: CrowdSimulation, ticks: number): { upper: number; lower: number; back: number } {
  const crossings = { upper: 0, lower: 0, back: 0 };
  const isBehindWall = new Map<number, boolean>();
  for (let t = 0; t < ticks; t++) {
    sim.step();
    const agents = sim.agents;
    for (let i = 0; i < agents.count; i++) {
      const behind = agents.x(i) > WALL_X + 0.5;
      const before = isBehindWall.get(i) ?? false;
      isBehindWall.set(i, behind);
      if (behind && !before) {
        crossings[agents.y(i) < 8 ? 'upper' : 'lower']++;
      } else if (!behind && before) {
        crossings.back++;
      }
    }
  }
  return crossings;
}

function exitCosts({ grid }: World): number[][] {
  return grid.getSectors().map(sector => {
    const id = sector.getId();
    return sector.getPortals().flatMap(portal => [...grid.getPortalMap().get(portal.getId())!.getExits(id).values()]);
  });
}

describe('congestion and bottlenecks in different sectors', () => {
  it('sends a new route through the gap in the other sector only with terrain costs', () => {
    const southernmostRowOfRoutePastJam = (portalCosts: PortalCosts): number => {
      const world = worldWithTwoGaps(portalCosts);
      const sim = simulation(world, { congestion: new DensityCostModel() });
      for (let a = 0; a < 16; a++) {
        sim.addAgent({
          position: { x: 8.5 + (a % 4) * 0.8, y: 3 + Math.floor(a / 4) * 0.8 },
          radius: 0.35,
          maxSpeed: 1,
        });
      }
      for (let t = 0; t < 200; t++) {
        sim.step();
      }
      const request = { gridId: 0, start: { ne: 1, se: 4 }, target: { ne: 21, se: 4 } };
      return Math.max(...world.pathfinder.getPath(request).waypoints.map(({ se }) => se));
    };
    expect(southernmostRowOfRoutePastJam('distance')).toBeLessThan(8);
    expect(southernmostRowOfRoutePastJam('terrain')).toBe(11);
  });

  it('gets the whole crowd through both gaps without turning back', () => {
    const withDistance = wallCrossingsPerGap(crowdBeforeUpperGap(worldWithTwoGaps('distance')), 1200);
    const withTerrain = wallCrossingsPerGap(crowdBeforeUpperGap(worldWithTwoGaps('terrain')), 1200);
    expect(withTerrain.lower).toBeGreaterThan(withDistance.lower);
    expect(withTerrain.upper + withTerrain.lower).toBe(40);
    expect(withTerrain.back).toBe(0);
  });

  it('restores the portal costs when the congestion model is disposed', () => {
    const world = worldWithTwoGaps('terrain');
    const before = exitCosts(world);
    const sim = crowdBeforeUpperGap(world);
    wallCrossingsPerGap(sim, 100);
    expect(exitCosts(world)).not.toEqual(before);
    sim.dispose();
    expect(exitCosts(world)).toEqual(before);
  });

  it('continues a snapshot bit-identically and rejects a grid with other portal costs', () => {
    const world = worldWithTwoGaps('terrain');
    const sim = crowdBeforeUpperGap(world);
    wallCrossingsPerGap(sim, 100);
    const snapshot = sim.snapshot();
    const restoreIn = ({ pathfinder }: World) =>
      CrowdSimulation.restore(pathfinder, 0, { timestep: TIMESTEP, congestion: new DensityCostModel() }, snapshot);

    const freshWorld = worldWithTwoGaps('terrain');
    const restored = restoreIn(freshWorld);
    expect(exitCosts(freshWorld)).toEqual(exitCosts(world));
    for (let t = 0; t < 300; t++) {
      sim.step();
      restored.step();
    }
    expect(restored.stateHash()).toBe(sim.stateHash());
    expect(() => restoreIn(worldWithTwoGaps('distance'))).toThrow(SnapshotError);
  });

  it('restores the portal costs when a restore fails', () => {
    const sim = crowdBeforeUpperGap(worldWithTwoGaps('terrain'));
    wallCrossingsPerGap(sim, 100);
    const truncated = sim.snapshot().slice(0, -8);
    const world = worldWithTwoGaps('terrain');
    const before = exitCosts(world);
    expect(() =>
      CrowdSimulation.restore(
        world.pathfinder,
        0,
        { timestep: TIMESTEP, congestion: new DensityCostModel() },
        truncated,
      ),
    ).toThrow(SnapshotError);
    expect(exitCosts(world)).toEqual(before);
  });
});
