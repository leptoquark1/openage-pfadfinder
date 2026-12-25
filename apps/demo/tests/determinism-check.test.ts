import { describe, expect, it } from 'vitest';
import { type CrowdPreset, withCrowdPreset } from '../src/world/crowd.js';
import type { DeterminismCheck } from '../src/world/determinism-check.js';
import { CELL_SIZE, World } from '../src/world/world.js';

const px = (cell: number) => cell * CELL_SIZE + CELL_SIZE / 2;

function busyWorld(preset: CrowdPreset): World {
  const world = new World();
  world.resize(24, 16);
  world.setCrowdSettings({ ...withCrowdPreset(world.getCrowdSettings(), preset), congestion: true, math: 'strict' });
  world.setTargetAt(px(20), px(8));
  for (let k = 0; k < 24; k++) {
    world.addMob(px(2 + (k % 6)), px(4 + Math.floor(k / 6)));
  }
  world.paintTerrain(px(12), px(8), 'mud');
  world.addMovingObstacle(px(14), px(5));
  return world;
}

function run(world: World, frames: number, from: number): void {
  for (let i = 0; i < frames; i++) {
    world.step(16, from + i * 16);
  }
}

describe('determinism check', () => {
  it.each(['socialForce', 'orca'] as const)('finds no difference with the %s preset', preset => {
    const world = busyWorld(preset);
    run(world, 120, 0);
    expect(world.startDeterminismCheck(300)).toBe(true);
    run(world, 400, 2000);
    expect(world.getDeterminismReport()).toEqual({
      ticks: 300,
      totalTicks: 300,
      differingAgents: 0,
      maxDeviation: 0,
      status: 'done',
    });
  });

  it('reports a shadow that drifts apart', () => {
    const world = busyWorld('socialForce');
    run(world, 60, 0);
    world.startDeterminismCheck(100);
    const check = (world as unknown as { motion: { determinismCheck: DeterminismCheck } }).motion.determinismCheck;
    check.shadow.simulation.teleport(world.getMobs()[0]!.agent, { x: 3.5, y: 12.5 });
    run(world, 120, 1000);
    const report = world.getDeterminismReport()!;
    expect(report.differingAgents).toBeGreaterThan(0);
    expect(report.maxDeviation).toBeGreaterThan(0);
  });

  it('ends on a crowd rebuild and needs a crowd', () => {
    const empty = new World();
    expect(empty.startDeterminismCheck()).toBe(false);
    const world = busyWorld('socialForce');
    run(world, 30, 0);
    world.startDeterminismCheck(300);
    run(world, 10, 1000);
    world.setCrowdSettings({ solver: 'orca' });
    expect(world.getDeterminismReport()?.status).toBe('ended');
    run(world, 10, 2000);
    expect(world.getDeterminismReport()?.ticks).toBeLessThan(300);
  });
});
