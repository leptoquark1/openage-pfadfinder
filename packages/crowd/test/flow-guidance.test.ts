import { COST_IMPASSABLE, COST_MIN } from '@leptoquark1/openage-pfadfinder';
import { SocialForceSolver } from '../src/solvers/social-force.ts';
import { describe, expect, it } from 'vitest';
import { FlowRouteGuidance } from '../src/guidance/flow-route.ts';
import { Invalidation } from '../src/guidance/types.ts';
import { openWorld, runUntil, simulation, worldFromRows } from './helpers.ts';

function twoGroups() {
  const world = openWorld(32, 32);
  const guidance = new FlowRouteGuidance(world.pathfinder, 0, { maxPlansPerTick: 1 });
  const sim = simulation(world, { guidance });
  const ids = [0, 1].map(group =>
    sim.addAgent({
      position: { x: 2.5 + group * 2, y: 2.5 },
      radius: 0.4,
      maxSpeed: 2,
      group,
      goal: { ne: 28, se: 28 },
    }),
  );
  sim.step();
  sim.step();
  expect(guidance.getPlanCount()).toBe(2);
  const sector = world.grid.getSectorAt(2, 2)!;
  return { world, guidance, sim, ids, sector };
}

describe('FlowRouteGuidance', () => {
  it('needs a known grid', () => {
    expect(() => new FlowRouteGuidance(openWorld(8, 8).pathfinder, 3)).toThrow(RangeError);
  });

  it('lets a group with one goal share its routes', () => {
    const world = openWorld(32, 32);
    const guidance = new FlowRouteGuidance(world.pathfinder, 0);
    const sim = simulation(world, { guidance });
    const ids: number[] = [];
    for (let k = 0; k < 10; k++) {
      ids.push(
        sim.addAgent({
          position: { x: 2.5 + (k % 5), y: 2.5 + Math.floor(k / 5) },
          radius: 0.4,
          maxSpeed: 2,
          goal: { ne: 28, se: 28 },
        }),
      );
    }
    runUntil(sim, () => ids.every(id => sim.getState(id) === 'ARRIVED'), 1500);
    expect(ids.every(id => sim.getState(id) === 'ARRIVED')).toBe(true);
    expect(guidance.getPlanCount()).toBeLessThanOrEqual(3);
  });

  it('plans separately for other groups', () => {
    const { guidance, ids } = twoGroups();
    expect(guidance.getRouteCount()).toBe(2);
    const a = guidance.getRoute(ids[0]!);
    expect(a).not.toBeNull();
    expect(a?.getTarget()).toEqual({ ne: 28, se: 28 });
    expect(guidance.getRoute(ids[1]!)).not.toBe(a);
    expect(guidance.getRoute(999)).toBeNull();
  });

  it('waits while the planning budget is used up', () => {
    const world = openWorld(32, 32);
    const guidance = new FlowRouteGuidance(world.pathfinder, 0, { maxPlansPerTick: 1 });
    const sim = simulation(world, { guidance, preferredModifiers: [], solver: new SocialForceSolver({ forces: [] }) });
    const [, waiting] = [0, 1].map(group =>
      sim.addAgent({
        position: { x: 2.5 + group * 2, y: 2.5 },
        radius: 0.4,
        maxSpeed: 2,
        group,
        goal: { ne: 28, se: 28 },
      }),
    );
    sim.step();
    expect(guidance.getPlanCount()).toBe(1);
    expect(sim.getVelocity(waiting!)).toEqual({ x: 0, y: 0 });
    expect(sim.getState(waiting!)).toBe('MOVING');
  });

  it('replans STALE routes within the budget and follows them meanwhile', () => {
    const { guidance, sim, ids, sector } = twoGroups();
    const field = sector.getCostField();
    const costs = field.getCosts().slice();
    costs[7 + 7 * 8] = COST_MIN + 5;
    field.setCosts(costs);
    guidance.invalidate(new Set([sector.getId()]), Invalidation.STALE);
    sim.step();
    expect(guidance.getPlanCount()).toBe(3);
    for (const id of ids) {
      expect(Math.hypot(sim.getVelocity(id).x, sim.getVelocity(id).y)).toBeGreaterThan(0.1);
    }
    sim.step();
    expect(guidance.getPlanCount()).toBe(4);
  });

  it('replans UNSAFE routes at once, outside the budget', () => {
    const { guidance, sim, ids } = twoGroups();
    sim.applyTerrain([{ ne: 6, se: 6, cost: COST_IMPASSABLE }]);
    sim.step();
    expect(guidance.getPlanCount()).toBe(4);
    runUntil(sim, () => ids.every(id => sim.getState(id) === 'ARRIVED'), 1500);
    expect(ids.every(id => sim.getState(id) === 'ARRIVED')).toBe(true);
  });

  it('treats a cost change nobody announced as UNSAFE', () => {
    const { world, guidance, sim } = twoGroups();
    world.grid.updateCosts([{ ne: 6, se: 6, cost: COST_IMPASSABLE }]);
    sim.step();
    expect(guidance.getPlanCount()).toBe(4);
  });

  it('treats a STALE write on top of an unannounced change as UNSAFE', () => {
    const { world, guidance, sim, sector } = twoGroups();
    world.grid.updateCosts([{ ne: 6, se: 6, cost: COST_IMPASSABLE }]);
    const field = sector.getCostField();
    field.setCosts(field.getCosts().slice());
    guidance.invalidate(new Set([sector.getId()]), Invalidation.STALE);
    sim.step();
    expect(guidance.getPlanCount()).toBe(4);
  });

  it('keeps consecutive STALE writes STALE', () => {
    const { guidance, sim, sector } = twoGroups();
    const field = sector.getCostField();
    for (let write = 0; write < 2; write++) {
      field.setCosts(field.getCosts().slice());
      guidance.invalidate(new Set([sector.getId()]), Invalidation.STALE);
    }
    sim.step();
    expect(guidance.getPlanCount()).toBe(3);
  });

  it('keeps a route UNSAFE when a STALE announcement follows an UNSAFE one', () => {
    const { guidance, sim, sector } = twoGroups();
    const field = sector.getCostField();
    field.setCosts(field.getCosts().slice());
    guidance.invalidate(new Set([sector.getId()]), Invalidation.UNSAFE);
    field.setCosts(field.getCosts().slice());
    guidance.invalidate(new Set([sector.getId()]), Invalidation.STALE);
    sim.step();
    expect(guidance.getPlanCount()).toBe(4);
  });

  it('ignores invalidations of nothing or of unknown sectors', () => {
    const { guidance, sim } = twoGroups();
    guidance.invalidate(new Set(), Invalidation.UNSAFE);
    guidance.invalidate(new Set([999]), Invalidation.UNSAFE);
    sim.step();
    expect(guidance.getPlanCount()).toBe(2);
  });

  it('retries unreachable goals after the retry interval or a cost change', () => {
    const world = openWorld(16, 16);
    world.grid.updateCosts(Array.from({ length: 16 }, (_, se) => ({ ne: 7, se, cost: COST_IMPASSABLE })));
    const guidance = new FlowRouteGuidance(world.pathfinder, 0, { retryInterval: 10 });
    const sim = simulation(world, { guidance });
    const id = sim.addAgent({ position: { x: 2.5, y: 8.5 }, radius: 0.4, maxSpeed: 2, goal: { ne: 12, se: 8 } });
    sim.step();
    expect(sim.getState(id)).toBe('UNREACHABLE');
    const plans = guidance.getPlanCount();
    for (let t = 0; t < 5; t++) {
      sim.step();
    }
    expect(guidance.getPlanCount()).toBe(plans);
    for (let t = 0; t < 6; t++) {
      sim.step();
    }
    expect(guidance.getPlanCount()).toBe(plans + 1);
    sim.applyTerrain([{ ne: 7, se: 8, cost: COST_MIN }]);
    runUntil(sim, () => sim.getState(id) === 'ARRIVED', 400);
    expect(sim.getState(id)).toBe('ARRIVED');
  });

  it('plans at once for an unreachable agent teleported out of its pocket', () => {
    const world = worldFromRows(['....', '.###', '.#.#', '.###']);
    const guidance = new FlowRouteGuidance(world.pathfinder, 0, { retryInterval: 1000 });
    const sim = simulation(world, { guidance });
    const id = sim.addAgent({ position: { x: 2.5, y: 2.5 }, radius: 0.4, maxSpeed: 2, goal: { ne: 6, se: 6 } });
    sim.step();
    expect(sim.getState(id)).toBe('UNREACHABLE');
    sim.teleport(id, { x: 0.5, y: 6.5 });
    sim.step();
    expect(sim.getState(id)).toBe('MOVING');
    expect(guidance.getRoute(id)).not.toBeNull();
  });

  it('drops routes nobody used for a while', () => {
    const world = openWorld(32, 32);
    const guidance = new FlowRouteGuidance(world.pathfinder, 0, { routeTtl: 5 });
    const sim = simulation(world, { guidance });
    const id = sim.addAgent({ position: { x: 2.5, y: 2.5 }, radius: 0.4, maxSpeed: 2, goal: { ne: 28, se: 28 } });
    sim.step();
    expect(guidance.getRouteCount()).toBe(1);
    sim.setGoal(id, null);
    for (let t = 0; t < 7; t++) {
      sim.step();
    }
    expect(guidance.getRouteCount()).toBe(0);
    guidance.dispose();
  });

  it('steers straight at the goal center inside the goal cell', () => {
    const sim = simulation(openWorld(16, 16), {
      preferredModifiers: [],
      solver: new SocialForceSolver({ forces: [] }),
    });
    const id = sim.addAgent({ position: { x: 4.1, y: 4.1 }, radius: 0.4, maxSpeed: 2, goal: { ne: 4, se: 4 } });
    sim.step();
    const v = sim.getVelocity(id);
    expect(v.x).toBeGreaterThan(0);
    expect(v.x).toBeCloseTo(v.y);
    expect(runUntil(sim, () => sim.getState(id) === 'ARRIVED', 40)).toBeLessThan(20);
  });

  for (const [aim, target] of [
    ['the flow', undefined],
    ['its own target', { x: 7.5, y: 2.1 }],
  ] as const) {
    it(`keeps its radius of clearance from a corner on the straight line to ${aim}`, () => {
      const world = openWorld(16, 16);
      world.grid.updateCosts([{ ne: 4, se: 1, cost: COST_IMPASSABLE }]);
      const sim = simulation(world, { preferredModifiers: [], solver: new SocialForceSolver({ forces: [] }) });
      const id = sim.addAgent({ position: { x: 1.5, y: 2.1 }, radius: 0.4, maxSpeed: 2 });
      sim.setGoal(id, { ne: 7, se: 2 }, target);
      let clearance = Infinity;
      const arrival = runUntil(
        sim,
        () => {
          const { x, y } = sim.getPosition(id);
          clearance = Math.min(clearance, Math.hypot(x - Math.min(Math.max(x, 4), 5), y - Math.min(Math.max(y, 1), 2)));
          return sim.getState(id) === 'ARRIVED';
        },
        200,
      );
      expect(arrival).toBeLessThan(200);
      expect(clearance).toBeGreaterThan(0.45);
    });
  }

  it('keeps routes of very large group numbers apart', () => {
    const world = openWorld(32, 32);
    const guidance = new FlowRouteGuidance(world.pathfinder, 0);
    const sim = simulation(world, { guidance });
    const big = 2 ** 40;
    const a = sim.addAgent({
      position: { x: 2.5, y: 2.5 },
      radius: 0.4,
      maxSpeed: 2,
      group: big,
      goal: { ne: 28, se: 28 },
    });
    const b = sim.addAgent({
      position: { x: 4.5, y: 2.5 },
      radius: 0.4,
      maxSpeed: 2,
      group: big + 1,
      goal: { ne: 28, se: 29 },
    });
    sim.step();
    sim.step();
    expect(guidance.getPlanCount()).toBe(2);
    expect(guidance.getRoute(a)).not.toBe(guidance.getRoute(b));
  });

  it('cuts across the staircase of the transit sectors by looking far ahead', () => {
    const walk = (lookahead: number) => {
      const world = openWorld(40, 24);
      const guidance = new FlowRouteGuidance(world.pathfinder, 0, { lookahead });
      const sim = simulation(world, { guidance, preferredModifiers: [] });
      const id = sim.addAgent({ position: { x: 2.5, y: 2.5 }, radius: 0.4, maxSpeed: 2, goal: { ne: 37, se: 21 } });
      let length = 0;
      let prev = sim.getPosition(id);
      runUntil(
        sim,
        () => {
          const p = sim.getPosition(id);
          length += Math.hypot(p.x - prev.x, p.y - prev.y);
          prev = p;
          return sim.getState(id) === 'ARRIVED';
        },
        1000,
      );
      expect(sim.getState(id)).toBe('ARRIVED');
      return length;
    };
    const straight = Math.hypot(35, 19);
    expect(walk(3)).toBeGreaterThan(straight * 1.1);
    expect(walk(24)).toBeLessThan(straight * 1.02);
  });

  it('changes its options live and validates them', () => {
    const world = openWorld(16, 16);
    const guidance = new FlowRouteGuidance(world.pathfinder, 0);
    expect(guidance.options).toEqual({
      maxPlansPerTick: 8,
      lookahead: 24,
      slowRadius: 1.5,
      retryInterval: 20,
      routeTtl: 200,
    });
    guidance.configure({ lookahead: 6 });
    expect(guidance.options.lookahead).toBe(6);
    expect(guidance.options.slowRadius).toBe(1.5);
    for (const lookahead of [0, -1, 2.5, Number.NaN, Infinity]) {
      expect(() => guidance.configure({ lookahead, slowRadius: 3 })).toThrow(RangeError);
    }
    expect(guidance.options).toMatchObject({ lookahead: 6, slowRadius: 1.5 });
    for (const invalid of [
      { maxPlansPerTick: -1 },
      { maxPlansPerTick: 0 },
      { maxPlansPerTick: 1.5 },
      { routeTtl: 0 },
    ]) {
      expect(() => new FlowRouteGuidance(world.pathfinder, 0, invalid)).toThrow(RangeError);
    }
  });

  it('looks ahead as far as newly configured, also on routes in use', () => {
    const world = openWorld(40, 24);
    const guidance = new FlowRouteGuidance(world.pathfinder, 0);
    const sim = simulation(world, { guidance, preferredModifiers: [], solver: new SocialForceSolver({ forces: [] }) });
    const id = sim.addAgent({ position: { x: 2.5, y: 2.5 }, radius: 0.4, maxSpeed: 2, goal: { ne: 37, se: 21 } });
    for (let t = 0; t < 20; t++) {
      sim.step();
    }
    expect(sim.getVelocity(id).y).toBeGreaterThan(0.3);
    guidance.configure({ lookahead: 1 });
    for (let t = 0; t < 20; t++) {
      sim.step();
    }
    expect(Math.abs(sim.getVelocity(id).y)).toBeLessThan(0.1);
  });
});
