import { describe, expect, it } from 'vitest';
import { OverlapResolver } from '../src/collision/overlap.ts';
import { DensityCostModel } from '../src/congestion/density-cost.ts';
import { SocialForceSolver } from '../src/solvers/social-force.ts';
import { PowerLawAvoidance } from '../src/steering/power-law.ts';
import { Separation } from '../src/steering/separation.ts';
import { SideRule } from '../src/steering/side-rule.ts';
import { contextOf, openWorld, simulation } from './helpers.ts';

describe('configure()', () => {
  it('changes the power law live and validates', () => {
    const law = new PowerLawAvoidance();
    const before = law.pairForce(-2, 0, 2, 0, 1)!.x;
    law.configure({ strength: 3 });
    expect(law.pairForce(-2, 0, 2, 0, 1)!.x).toBeCloseTo(before * 2);
    expect(law.options.strength).toBe(3);
    expect(law.options.horizon).toBe(3);
    law.configure({ horizon: 0.1 });
    expect(law.pairForce(-2, 0, 2, 0, 1)).toBeNull();
    expect(() => law.configure({ tau0: 0 })).toThrow(RangeError);
    expect(() => law.configure({ strength: Number.NaN })).toThrow(RangeError);
  });

  it('changes the relaxation time of the social force solver live and validates', () => {
    const solver = new SocialForceSolver({ forces: [] });
    const { ctx, neighborsOf } = contextOf([{ x: 0, y: 0 }]);
    const out = { x: 0, y: 0 };
    solver.solve(ctx, 0, neighborsOf(0), { x: 1, y: 0 }, out);
    expect(out.x).toBeCloseTo(0.1);
    solver.configure({ relaxationTime: 0.1 });
    expect(solver.options).toEqual({ relaxationTime: 0.1 });
    solver.solve(ctx, 0, neighborsOf(0), { x: 1, y: 0 }, out);
    expect(out.x).toBeCloseTo(0.5);
    expect(() => solver.configure({ relaxationTime: 0 })).toThrow(RangeError);
    expect(() => new SocialForceSolver({ relaxationTime: Number.NaN })).toThrow(RangeError);
    expect(solver.options.relaxationTime).toBe(0.1);
  });

  it('changes the separation range live', () => {
    const sep = new Separation();
    const { ctx, neighborsOf } = contextOf([
      { x: 0, y: 0, r: 0.4 },
      { x: 1.3, y: 0, r: 0.4 },
    ]);
    const out = { x: 0, y: 0 };
    sep.accumulate(ctx, 0, neighborsOf(0), out);
    expect(out.x).toBe(0);
    sep.configure({ range: 1 });
    expect(sep.options).toEqual({ range: 1, strength: 8 });
    sep.accumulate(ctx, 0, neighborsOf(0), out);
    expect(out.x).toBeLessThan(0);
    expect(() => sep.configure({ range: 0 })).toThrow(RangeError);
  });

  it('switches the side of the side rule live and validates', () => {
    const rule = new SideRule();
    const { ctx, neighborsOf } = contextOf([
      { x: 0, y: 0, vx: 1 },
      { x: 3, y: 0, vx: -1 },
    ]);
    const v = { x: 1, y: 0 };
    rule.configure({ side: 'left' });
    rule.apply(ctx, 0, neighborsOf(0), v);
    expect(v.y).toBeLessThan(0);
    expect(rule.options.side).toBe('left');
    expect(rule.options.strength).toBe(1);
    expect(() => rule.configure({ side: 'up' as 'left' })).toThrow(RangeError);
    expect(() => rule.configure({ angle: 120 })).toThrow(RangeError);
    expect(() => rule.configure({ horizon: 0 })).toThrow(RangeError);
  });

  it('changes the congestion model live, also its timing once attached', () => {
    const model = new DensityCostModel();
    model.configure({ costPerDensity: 80, maxSurcharge: 999 });
    expect(model.options.costPerDensity).toBe(80);
    expect(model.options.maxSurcharge).toBe(254);
    simulation(openWorld(16, 16), { congestion: model });
    model.configure({ commitInterval: 1, dwellTime: 0, smoothingTime: 0 });
    expect(model.options.commitInterval).toBe(1);
    expect(() => model.configure({ commitInterval: 0 })).toThrow(RangeError);
    expect(() => model.configure({ freeDensity: -1 })).toThrow(RangeError);
  });
});

describe('configure() of the simulation and the overlap resolver', () => {
  it('changes the simulation options live and validates', () => {
    const sim = simulation(openWorld(16, 16));
    expect(sim.options).toEqual({
      neighborRadius: 4,
      maxNeighbors: 10,
      arrivalRadius: 0.5,
      arrivalChainGap: 0.2,
      stuckDistance: 0.5,
      stuckTime: 2,
    });
    const id = sim.addAgent({ position: { x: 2.5, y: 2.5 }, radius: 0.4, maxSpeed: 1, goal: { ne: 6, se: 2 } });
    sim.configure({ arrivalRadius: 4.5 });
    sim.step();
    expect(sim.getState(id)).toBe('ARRIVED');
    expect(() => sim.configure({ neighborRadius: 6, maxNeighbors: 2.5 })).toThrow(RangeError);
    expect(() => sim.configure({ stuckTime: 0 })).toThrow(RangeError);
    expect(sim.options.neighborRadius).toBe(4);
    expect(sim.options.arrivalRadius).toBe(4.5);
  });

  it('changes the overlap resolver live and validates', () => {
    const overlap = new OverlapResolver();
    overlap.configure({ iterations: 2 });
    expect(overlap.options).toEqual({ iterations: 2, stiffness: 1 });
    expect(() => overlap.configure({ iterations: 1, stiffness: 1.5 })).toThrow(RangeError);
    expect(() => overlap.configure({ iterations: 0.5 })).toThrow(RangeError);
    expect(overlap.options).toEqual({ iterations: 2, stiffness: 1 });
  });
});

describe('configure() with an invalid option', () => {
  it('changes nothing at all', () => {
    const law = new PowerLawAvoidance();
    expect(() => law.configure({ strength: 2, tau0: 0 })).toThrow(RangeError);
    expect(law.options.strength).toBe(1.5);
    const sep = new Separation();
    expect(() => sep.configure({ strength: 1, range: 0 })).toThrow(RangeError);
    expect(sep.options.strength).toBe(8);
    const side = new SideRule();
    expect(() => side.configure({ side: 'left', horizon: 0 })).toThrow(RangeError);
    expect(side.options.side).toBe('right');
    const cost = new DensityCostModel();
    expect(() => cost.configure({ costPerDensity: 10, commitInterval: 0 })).toThrow(RangeError);
    expect(cost.options.costPerDensity).toBe(40);
  });

  it('rejects NaN for the congestion thresholds and steps', () => {
    const cost = new DensityCostModel();
    for (const key of ['riseThreshold', 'fallThreshold', 'maxStep'] as const) {
      expect(() => cost.configure({ [key]: Number.NaN })).toThrow(RangeError);
    }
    expect(cost.options.maxStep).toBe(15);
  });
});

describe('initial velocity', () => {
  it('starts an agent with the given velocity and validates it', () => {
    const sim = simulation(openWorld(16, 16));
    const id = sim.addAgent({ position: { x: 4.5, y: 4.5 }, radius: 0.4, maxSpeed: 2, velocity: { x: 1, y: -0.5 } });
    expect(sim.getVelocity(id)).toEqual({ x: 1, y: -0.5 });
    const count = sim.agentCount;
    expect(() =>
      sim.addAgent({ position: { x: 4.5, y: 4.5 }, radius: 0.4, maxSpeed: 2, velocity: { x: Infinity, y: 0 } }),
    ).toThrow(RangeError);
    expect(sim.agentCount).toBe(count);
  });
});
