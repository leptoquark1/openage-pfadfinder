import { describe, expect, it } from 'vitest';
import { stateCode } from '../src/agents.ts';
import { HoldPosition } from '../src/arrival/hold-position.ts';
import { StepAsideReturnHome } from '../src/arrival/step-aside.ts';
import type { ArrivalBehavior } from '../src/arrival/types.ts';
import { CrowdSimulation } from '../src/simulation.ts';
import { fallbackDirection } from '../src/steering/fallback.ts';
import type { AgentState } from '../src/types.ts';
import { type Body, contextOf, openWorld, runUntil, simulation } from './helpers.ts';

function parkedSim(arrival: ArrivalBehavior = new StepAsideReturnHome()) {
  return simulation(openWorld(32, 16), { arrival, preferredModifiers: [] });
}

function park(sim: CrowdSimulation, x: number, y: number): number {
  return sim.addAgent({
    position: { x, y },
    radius: 0.35,
    maxSpeed: 1.5,
    group: 1,
    goal: { ne: Math.floor(x), se: Math.floor(y) },
    arrived: true,
  });
}

function mover(sim: CrowdSimulation, y: number): number {
  return sim.addAgent({ position: { x: 2.5, y }, radius: 0.35, maxSpeed: 1.5, goal: { ne: 28, se: Math.floor(y) } });
}

function yieldToMoverAtRest(parked: Body, moverAtRest: Body) {
  const { ctx, store, neighborsOf } = contextOf([parked, moverAtRest]);
  store.stateCode[1] = stateCode('MOVING');
  const out = { x: 0, y: 0 };
  const action = new StepAsideReturnHome({ sideStepSpeed: 0.5 }).preferredVelocity(
    { ...ctx, neighbors: { within: () => [0, 1] } },
    0,
    neighborsOf(0),
    out,
  );
  return { action, out };
}

describe('StepAsideReturnHome', () => {
  it('steps straight away from a mover at rest', () => {
    const { action, out } = yieldToMoverAtRest({ x: 5, y: 5 }, { x: 5.6, y: 5.8 });
    expect(action).toBe('yield');
    expect(out.x).toBeCloseTo(-0.6);
    expect(out.y).toBeCloseTo(-0.8);
  });

  it('leaves the spot it shares with a mover at rest in the fallback direction', () => {
    const { action, out } = yieldToMoverAtRest({ x: 5, y: 5 }, { x: 5, y: 5 });
    expect(action).toBe('yield');
    expect(out).toEqual(fallbackDirection(0, 1, { x: 0, y: 0 }));
  });

  it('lets a mover pass a parked agent, which returns home and arrives again', () => {
    const sim = parkedSim();
    const parked = park(sim, 14.5, 8.55);
    const home = sim.getHome(parked);
    const walker = mover(sim, 8.5);
    const states = new Set<AgentState>();
    runUntil(
      sim,
      () => {
        states.add(sim.getState(parked));
        return sim.hasArrived(walker) && sim.getState(parked) === 'ARRIVED' && states.has('YIELDING');
      },
      1500,
    );
    expect(states.has('YIELDING')).toBe(true);
    expect(sim.getState(walker)).toBe('ARRIVED');
    expect(sim.getState(parked)).toBe('ARRIVED');
    const p = sim.getPosition(parked);
    expect(Math.hypot(p.x - home.x, p.y - home.y)).toBeLessThanOrEqual(0.1);
  });

  it('counts a yielding agent with a goal as arrived', () => {
    const sim = parkedSim();
    const parked = park(sim, 14.5, 8.5);
    mover(sim, 8.5);
    runUntil(sim, () => sim.getState(parked) === 'YIELDING', 600);
    expect(sim.getState(parked)).toBe('YIELDING');
    expect(sim.hasArrived(parked)).toBe(true);
  });

  it('lets a mover cross a dense parked block', { timeout: 20_000 }, () => {
    const sim = parkedSim();
    const block: number[] = [];
    for (let row = 0; row < 5; row++) {
      for (let column = 0; column < 5; column++) {
        block.push(park(sim, 13 + column * 0.8 + (row & 1) * 0.4, 6.9 + row * 0.7));
      }
    }
    const walker = mover(sim, 8.5);
    const ticks = runUntil(sim, () => sim.hasArrived(walker), 2000);
    expect(ticks).toBeLessThan(2000);
    runUntil(sim, () => block.every(id => sim.getState(id) === 'ARRIVED'), 2000);
    expect(block.map(id => sim.getState(id))).toEqual(block.map(() => 'ARRIVED'));
  });

  it('settles an agent whose home another agent occupies', () => {
    const sim = parkedSim(new StepAsideReturnHome({ giveUpTime: 2 }));
    const first = park(sim, 10.5, 8.5);
    const second = park(sim, 10.5, 8.5);
    sim.step();
    sim.step();
    expect([first, second].map(id => sim.getState(id))).toEqual(['YIELDING', 'YIELDING']);
    runUntil(sim, () => [first, second].every(id => sim.getState(id) === 'ARRIVED'), 400);
    expect([first, second].map(id => sim.getState(id))).toEqual(['ARRIVED', 'ARRIVED']);
    const homes = [first, second].map(id => sim.getHome(id));
    expect(Math.hypot(homes[0]!.x - homes[1]!.x, homes[0]!.y - homes[1]!.y)).toBeGreaterThan(0.6);
  });

  it('keeps an agent without a goal idle after yielding', () => {
    const sim = parkedSim();
    const idle = sim.addAgent({ position: { x: 14.5, y: 8.5 }, radius: 0.35, maxSpeed: 1.5 });
    mover(sim, 8.5);
    const states = new Set<AgentState>();
    runUntil(
      sim,
      () => {
        states.add(sim.getState(idle));
        return states.has('YIELDING') && sim.getState(idle) === 'IDLE';
      },
      1500,
    );
    expect([...states]).toEqual(['IDLE', 'YIELDING']);
    expect(sim.hasArrived(idle)).toBe(false);
  });

  it.each([
    { moment: 'return home', walkerBeyond: 0 },
    { moment: 'make room for a mover', walkerBeyond: 13.5 },
  ])('continues bit-identically after a snapshot while agents $moment', ({ walkerBeyond }) => {
    const options = () => ({ timestep: 1 / 20, arrival: new StepAsideReturnHome(), preferredModifiers: [] });
    const sim = new CrowdSimulation(openWorld(32, 16).pathfinder, 0, options());
    const block = [0, 1, 2].map(k => park(sim, 14.5, 7.7 + k * 0.8));
    const walker = mover(sim, 8.5);
    const yieldingCount = () => block.filter(id => sim.getState(id) === 'YIELDING').length;
    runUntil(sim, () => sim.getPosition(walker).x > walkerBeyond && yieldingCount() > 1, 600);
    expect(yieldingCount()).toBeGreaterThan(1);
    const copy = CrowdSimulation.restore(openWorld(32, 16).pathfinder, 0, options(), sim.snapshot());
    for (let t = 0; t < 400; t++) {
      sim.step();
      copy.step();
      expect(copy.stateHash()).toBe(sim.stateHash());
    }
    expect(copy.snapshot()).toEqual(sim.snapshot());
  });

  it('validates and changes its options live', () => {
    const behavior = new StepAsideReturnHome();
    expect(behavior.options).toEqual({
      horizon: 1.5,
      inflate: 1.3,
      lookRadius: 3,
      sideStepSpeed: 0.7,
      returnDelay: 1,
      homeTolerance: 0.1,
      giveUpTime: 4,
    });
    behavior.configure({ returnDelay: 0 });
    expect(behavior.options.returnDelay).toBe(0);
    expect(() => behavior.configure({ horizon: 0 })).toThrow(RangeError);
    expect(() => behavior.configure({ returnDelay: 2, giveUpTime: -1 })).toThrow(RangeError);
    expect(behavior.options.returnDelay).toBe(0);
  });
});

describe('HoldPosition', () => {
  it('never yields', () => {
    const sim = parkedSim(new HoldPosition());
    const parked = park(sim, 14.5, 8.5);
    mover(sim, 8.5);
    for (let t = 0; t < 400; t++) {
      sim.step();
      expect(sim.getState(parked)).toBe('ARRIVED');
    }
  });
});

describe('home', () => {
  it('is where the agent arrived, was added without a goal or teleported to', () => {
    const sim = simulation(openWorld(16, 16));
    const idle = sim.addAgent({ position: { x: 3.25, y: 4.75 }, radius: 0.4, maxSpeed: 1 });
    expect(sim.getHome(idle)).toEqual({ x: 3.25, y: 4.75 });
    sim.teleport(idle, { x: 6.5, y: 6.5 });
    expect(sim.getHome(idle)).toEqual({ x: 6.5, y: 6.5 });
    const walker = sim.addAgent({ position: { x: 2.5, y: 2.5 }, radius: 0.4, maxSpeed: 1, goal: { ne: 10, se: 2 } });
    runUntil(sim, () => sim.getState(walker) === 'ARRIVED', 400);
    const p = sim.getPosition(walker);
    const home = sim.getHome(walker);
    expect(Math.hypot(home.x - 10.5, home.y - 2.5)).toBeLessThanOrEqual(0.5);
    expect(Math.hypot(home.x - p.x, home.y - p.y)).toBeLessThan(0.1);
  });
});
