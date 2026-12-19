import { COST_MIN } from '@leptoquark1/openage-pfadfinder';
import { describe, expect, it } from 'vitest';
import { PathGuidance } from '../src/guidance/path.ts';
import { CrowdSimulation } from '../src/simulation.ts';
import { SlotTargets } from '../src/targets/slots.ts';
import type { Vec2 } from '../src/vec2.ts';
import { openWorld, runUntil, simulation, type World, worldFromRows } from './helpers.ts';

const ROOM = [
  '################',
  '#..............#',
  '#..............#',
  '#..............#',
  '#......#.......#',
  '#......#.......#',
  '#......#.......#',
  '#......#.......#',
  '#......#########',
  '#..............#',
  '#..............#',
  '#..............#',
  '#..............#',
  '################',
];

function parkingSim(world: World, count: number, options: { spacing?: number; searchRadius?: number } = {}) {
  const sim = simulation(world, { targets: new SlotTargets(options), arrivalChainGap: 0 });
  const ids: number[] = [];
  for (let k = 0; k < count; k++) {
    ids.push(
      sim.addAgent({
        position: { x: 1.5 + (k % 4), y: 1.5 + Math.floor(k / 4) },
        radius: 0.35,
        maxSpeed: 2,
        goal: { ne: 9, se: 6 },
      }),
    );
  }
  return { sim, ids };
}

function targetsOf(sim: CrowdSimulation, ids: readonly number[]): Vec2[] {
  return ids.map(id => sim.getTarget(id));
}

function clearance(world: World, p: Vec2): number {
  let nearest = Infinity;
  for (let se = 0; se < world.height; se++) {
    for (let ne = 0; ne < world.width; ne++) {
      if (world.costs[ne + se * world.width] === 255) {
        const cx = Math.min(Math.max(p.x, ne), ne + 1);
        const cy = Math.min(Math.max(p.y, se), se + 1);
        nearest = Math.min(nearest, Math.hypot(p.x - cx, p.y - cy));
      }
    }
  }
  return nearest;
}

describe('SlotTargets', () => {
  it('gives distinct slots that are reachable and clear of walls', () => {
    const world = worldFromRows(ROOM);
    const { sim, ids } = parkingSim(world, 16, { searchRadius: 3 });
    sim.plan();
    const targets = targetsOf(sim, ids);
    for (const [k, t] of targets.entries()) {
      expect(clearance(world, t)).toBeGreaterThanOrEqual(0.35);
      expect(Math.floor(t.x)).toBeGreaterThan(7);
      expect(Math.abs(Math.floor(t.x) - 9) + Math.abs(Math.floor(t.y) - 6)).toBeLessThanOrEqual(3);
      for (const other of targets.slice(k + 1)) {
        expect(Math.hypot(t.x - other.x, t.y - other.y)).toBeGreaterThan(0.79);
      }
    }
  });

  it('skips the slots other agents with the same goal hold, whatever their group', () => {
    const world = openWorld(24, 24);
    const sim = simulation(world, { targets: new SlotTargets() });
    const add = (group: number, k: number) =>
      sim.addAgent({
        position: { x: 2.5 + k, y: 2.5 + group * 4 },
        radius: 0.35,
        maxSpeed: 2,
        group,
        goal: { ne: 12, se: 12 },
      });
    const first = [0, 1, 2, 3, 4].map(k => add(0, k));
    sim.step();
    const second = [0, 1, 2, 3, 4].map(k => add(1, k));
    sim.step();
    const later = [0, 1, 2].map(k => add(0, k + 6));
    sim.step();
    const all = targetsOf(sim, [...first, ...second, ...later]);
    for (const [k, t] of all.entries()) {
      for (const other of all.slice(k + 1)) {
        expect(Math.hypot(t.x - other.x, t.y - other.y)).toBeGreaterThan(0.79);
      }
    }
  });

  it('assigns the same slots in the same order every run', () => {
    const run = () => {
      const { sim, ids } = parkingSim(worldFromRows(ROOM), 12);
      sim.plan();
      return targetsOf(sim, ids);
    };
    expect(run()).toEqual(run());
  });

  it('sends the agents left over to the goal cell center', () => {
    const { sim, ids } = parkingSim(worldFromRows(ROOM), 6, { spacing: 2, searchRadius: 0 });
    sim.plan();
    expect(targetsOf(sim, ids).filter(t => t.x === 9.5 && t.y === 6.5).length).toBeGreaterThanOrEqual(5);
  });

  it('lets every agent arrive at its own slot with both guidance providers', { timeout: 20_000 }, () => {
    for (const guidance of ['flow', 'path'] as const) {
      const world = worldFromRows(ROOM);
      const sim = simulation(world, {
        targets: new SlotTargets(),
        arrivalChainGap: 0,
        arrivalRadius: 0.2,
        ...(guidance === 'path' && { guidance: new PathGuidance(world.pathfinder, 0) }),
      });
      const ids = [0, 1, 2, 3, 4, 5, 6, 7].map(k =>
        sim.addAgent({
          position: { x: 1.5 + (k % 4), y: 10.5 + Math.floor(k / 4) },
          radius: 0.35,
          maxSpeed: 2,
          goal: { ne: 11, se: 3 },
        }),
      );
      const distanceOnArrival = new Map<number, number>();
      runUntil(
        sim,
        () => {
          for (const id of ids) {
            if (sim.getState(id) === 'ARRIVED' && !distanceOnArrival.has(id)) {
              const p = sim.getPosition(id);
              const t = sim.getTarget(id);
              distanceOnArrival.set(id, Math.hypot(p.x - t.x, p.y - t.y));
            }
          }
          return distanceOnArrival.size === ids.length;
        },
        2000,
      );
      expect(distanceOnArrival.size).toBe(ids.length);
      expect(Math.max(...distanceOnArrival.values())).toBeLessThanOrEqual(0.2 + 1e-9);
    }
  });

  it('assigns a new slot when terrain blocks the old one', () => {
    const world = openWorld(24, 24);
    const { sim, ids } = parkingSim(world, 6);
    sim.plan();
    const before = sim.getTarget(ids[5]!);
    sim.applyTerrain([{ ne: Math.floor(before.x), se: Math.floor(before.y), cost: 255 }]);
    expect(sim.agents.targetPending(sim.agents.indexOf(ids[5]!))).toBe(true);
    sim.step();
    const after = sim.getTarget(ids[5]!);
    expect(clearance(world, after)).toBeGreaterThanOrEqual(0.35);
  });

  it('keeps the slot when a terrain change leaves the cost as it is', () => {
    const world = openWorld(24, 24);
    const { sim, ids } = parkingSim(world, 6);
    sim.plan();
    const target = sim.getTarget(ids[5]!);
    sim.applyTerrain([{ ne: Math.floor(target.x), se: Math.floor(target.y), cost: COST_MIN }]);
    expect(sim.agents.targetPending(sim.agents.indexOf(ids[5]!))).toBe(false);
  });

  it('validates and changes its options live', () => {
    const slots = new SlotTargets();
    expect(slots.options).toEqual({ spacing: 0.8, searchRadius: 6 });
    slots.configure({ spacing: 1.2 });
    expect(slots.options).toEqual({ spacing: 1.2, searchRadius: 6 });
    expect(() => slots.configure({ spacing: 0 })).toThrow(RangeError);
    expect(() => slots.configure({ spacing: 1, searchRadius: 1.5 })).toThrow(RangeError);
    expect(slots.options.spacing).toBe(1.2);
  });
});

describe('targets', () => {
  it('default to the goal cell center', () => {
    const sim = simulation(openWorld(16, 16));
    const id = sim.addAgent({ position: { x: 2.5, y: 2.5 }, radius: 0.4, maxSpeed: 1, goal: { ne: 9, se: 4 } });
    expect(sim.getTarget(id)).toEqual({ x: 9.5, y: 4.5 });
  });

  it('take an explicit point and reject one that is not finite or in a wall', () => {
    const world = worldFromRows(ROOM);
    const sim = simulation(world, { targets: new SlotTargets() });
    const id = sim.addAgent({ position: { x: 2.5, y: 2.5 }, radius: 0.3, maxSpeed: 2 });
    expect(() => sim.setGoal(id, { ne: 9, se: 6 }, { x: Number.NaN, y: 1 })).toThrow(RangeError);
    expect(() => sim.setGoal(id, { ne: 9, se: 6 }, { x: 7.5, y: 5.5 })).toThrow(RangeError);
    expect(sim.getState(id)).toBe('IDLE');
    sim.setGoal(id, { ne: 9, se: 6 }, { x: 10.25, y: 5.75 });
    sim.step();
    expect(sim.getTarget(id)).toEqual({ x: 10.25, y: 5.75 });
    runUntil(sim, () => sim.getState(id) === 'ARRIVED', 600);
    const p = sim.getPosition(id);
    expect(Math.hypot(p.x - 10.25, p.y - 5.75)).toBeLessThanOrEqual(0.5);
  });

  it('take an explicit point for a new agent and add nothing when it is rejected', () => {
    const sim = simulation(worldFromRows(ROOM));
    const agent = { position: { x: 2.5, y: 2.5 }, radius: 0.3, maxSpeed: 2, goal: { ne: 9, se: 6 } };
    expect(() => sim.addAgent({ ...agent, target: { x: 7.5, y: 5.5 } })).toThrow(RangeError);
    expect(sim.agentCount).toBe(0);
    const id = sim.addAgent({ ...agent, target: { x: 10.25, y: 5.75 } });
    expect(sim.getTarget(id)).toEqual({ x: 10.25, y: 5.75 });
  });

  it('stay pending across a snapshot taken between setGoal() and step()', () => {
    const world = worldFromRows(ROOM);
    const options = () => ({ timestep: 1 / 20, targets: new SlotTargets(), arrivalChainGap: 0 });
    const { sim, ids } = parkingSim(world, 8);
    const copy = CrowdSimulation.restore(worldFromRows(ROOM).pathfinder, 0, options(), sim.snapshot());
    expect(copy.agents.targetPending(0)).toBe(true);
    for (let t = 0; t < 50; t++) {
      sim.step();
      copy.step();
    }
    expect(targetsOf(copy, ids)).toEqual(targetsOf(sim, ids));
    expect(copy.stateHash()).toBe(sim.stateHash());
    expect(copy.snapshot()).toEqual(sim.snapshot());
  });
});
