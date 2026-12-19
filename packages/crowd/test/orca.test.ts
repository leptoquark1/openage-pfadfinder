import { describe, expect, it } from 'vitest';
import { linearProgram1, linearProgram2, linearProgram3, OrcaLines, OrcaSolver } from '../src/solvers/orca.ts';
import { crowdPresets } from '../src/presets.ts';
import type { Vec2 } from '../src/vec2.ts';
import { GridNavigation } from '../src/navigation.ts';
import { contextOf, minGap, openWorld, runUntil, simulation, worldFromRows } from './helpers.ts';

function lines(...defs: [number, number, number, number][]): OrcaLines {
  const result = new OrcaLines();
  for (const [px, py, dx, dy] of defs) {
    result.push(px, py, dx, dy);
  }
  return result;
}

function orcaSim(width = 32, height = 32) {
  return simulation(openWorld(width, height), {
    solver: new OrcaSolver(),
    preferredModifiers: [],
    overlap: null,
    neighborRadius: 8,
  });
}

describe('ORCA linear programs', () => {
  it('keeps the optimum when no line is violated', () => {
    const out: Vec2 = { x: 0, y: 0 };
    expect(linearProgram2(lines([0, -1, 1, 0]), 2, 0.5, 0.5, false, out)).toBe(1);
    expect(out).toEqual({ x: 0.5, y: 0.5 });
  });

  it('clamps the optimum to the speed circle', () => {
    const out: Vec2 = { x: 0, y: 0 };
    linearProgram2(new OrcaLines(), 1, 3, 4, false, out);
    expect(out.x).toBeCloseTo(0.6);
    expect(out.y).toBeCloseTo(0.8);
  });

  it('projects the optimum onto a violated line', () => {
    const out: Vec2 = { x: 0, y: 0 };
    expect(linearProgram2(lines([0, 0.5, 1, 0]), 2, 1, 0, false, out)).toBe(1);
    expect(out.x).toBeCloseTo(1);
    expect(out.y).toBeCloseTo(0.5);
  });

  it('finds the point on a line within the circle and the earlier lines', () => {
    const out: Vec2 = { x: 0, y: 0 };
    const pair = lines([0, 0.5, 1, 0], [0.25, 0, 0, -1]);
    expect(linearProgram1(pair, 1, 2, 0, 0, false, out)).toBe(true);
    expect(out.x).toBeCloseTo(0.25);
    expect(out.y).toBeCloseTo(0.5);
    expect(linearProgram1(lines([0, 3, 1, 0]), 0, 2, 0, 0, false, out)).toBe(false);
  });

  it('minimizes the largest violation when the lines leave no room', () => {
    const conflicting = lines([0, 0.5, 1, 0], [0, -0.5, -1, 0]);
    const out: Vec2 = { x: 0, y: 0 };
    const failed = linearProgram2(conflicting, 2, 0, 0, false, out);
    expect(failed).toBe(1);
    linearProgram3(conflicting, 0, failed, 2, out, new OrcaLines());
    expect(out.y).toBeCloseTo(0);
  });

  it('keeps every line when there are more than the initial capacity', () => {
    const many = new OrcaLines();
    for (let k = 0; k < 40; k++) {
      many.push(k, k + 0.25, k + 0.5, k + 0.75);
    }
    expect(many.count).toBe(40);
    for (const k of [0, 15, 16, 39]) {
      expect([many.pointX[k], many.pointY[k], many.directionX[k], many.directionY[k]]).toEqual([
        k,
        k + 0.25,
        k + 0.5,
        k + 0.75,
      ]);
    }
  });

  it('holds the obstacle lines while it minimizes the violation of the others', () => {
    const wallBelowThenNeighbors = lines([0, 0.2, 1, 0], [0, 0.5, 1, 0], [0, -0.5, -1, 0]);
    const out: Vec2 = { x: 0, y: 0 };
    const failed = linearProgram2(wallBelowThenNeighbors, 2, 0, 0, false, out);
    expect(failed).toBe(2);
    linearProgram3(wallBelowThenNeighbors, 1, failed, 2, out, new OrcaLines());
    expect(out.y).toBeCloseTo(0.2);
  });

  it('ignores an earlier line in the same direction as the violated one', () => {
    const sameDirection = lines([0, 0.5, 1, 0], [0, 1, 1, 0]);
    const out: Vec2 = { x: 0, y: 0.5 };
    linearProgram3(sameDirection, 0, 1, 2, out, new OrcaLines());
    expect(out.x).toBeCloseTo(0);
    expect(out.y).toBeCloseTo(2);
  });

  it('keeps the previous velocity when the obstacle lines leave no room', () => {
    const unreachableWall = lines([0, 3, 1, 0], [0, 0.5, 1, 0]);
    const out: Vec2 = { x: 0.25, y: 0 };
    linearProgram3(unreachableWall, 1, 1, 2, out, new OrcaLines());
    expect(out).toEqual({ x: 0.25, y: 0 });
  });
});

describe('OrcaSolver', () => {
  it('returns the preferred velocity without neighbors', () => {
    const { ctx, neighborsOf } = contextOf([{ x: 0, y: 0 }]);
    const out: Vec2 = { x: 0, y: 0 };
    new OrcaSolver().solve(ctx, 0, neighborsOf(0), { x: 1, y: 0.5 }, out);
    expect(out).toEqual({ x: 1, y: 0.5 });
  });

  it('ignores an overlapping neighbor whose center it reaches within exactly one tick', () => {
    const { ctx, neighborsOf } = contextOf([
      { x: 0, y: 0, vx: 2 },
      { x: 0.1, y: 0 },
    ]);
    const out: Vec2 = { x: 0, y: 0 };
    new OrcaSolver().solve(ctx, 0, neighborsOf(0), { x: 1, y: 0.5 }, out);
    expect(out).toEqual({ x: 1, y: 0.5 });
  });

  it('closes in on a wall no faster than the obstacle time horizon allows', () => {
    const { ctx, neighborsOf } = contextOf([{ x: 6.5, y: 2.5 }]);
    const navigation = new GridNavigation(worldFromRows(['........', '........', '.......#'], 8).grid);
    const out: Vec2 = { x: 0, y: 0 };
    new OrcaSolver({ obstacleTimeHorizon: 0.25 }).solve({ ...ctx, navigation }, 0, neighborsOf(0), { x: 2, y: 1 }, out);
    expect(out.x).toBeCloseTo((0.5 - 0.4) / 0.25);
    expect(out.y).toBeCloseTo(1);
    new OrcaSolver({ obstacleTimeHorizon: 0.25 }).solve(
      { ...ctx, navigation },
      0,
      neighborsOf(0),
      { x: -2, y: 0 },
      out,
    );
    expect(out).toEqual({ x: -2, y: 0 });
    new OrcaSolver().solve({ ...ctx, navigation }, 0, neighborsOf(0), { x: 1.5, y: 1 }, out);
    expect(out).toEqual({ x: 1.5, y: 1 });
  });

  it('slides along a straight wall at full speed', () => {
    const { ctx, neighborsOf } = contextOf([{ x: 3.3, y: 1.6 }]);
    const navigation = new GridNavigation(worldFromRows(['........', '........', '########'], 8).grid);
    const out: Vec2 = { x: 0, y: 0 };
    new OrcaSolver({ obstacleTimeHorizon: 0.25 }).solve({ ...ctx, navigation }, 0, neighborsOf(0), { x: 2, y: 0 }, out);
    expect(out).toEqual({ x: 2, y: 0 });
  });

  it('turns away from a head-on neighbor', () => {
    const { ctx, neighborsOf } = contextOf([
      { x: 0, y: 0, vx: 1 },
      { x: 3, y: 0.01, vx: -1 },
    ]);
    const out: Vec2 = { x: 0, y: 0 };
    new OrcaSolver().solve(ctx, 0, neighborsOf(0), { x: 1, y: 0 }, out);
    expect(Math.abs(out.y)).toBeGreaterThan(0.05);
  });

  it('keeps head-on agents apart', () => {
    const sim = orcaSim(32, 16);
    const a = sim.addAgent({ position: { x: 3.5, y: 8.5 }, radius: 0.4, maxSpeed: 1.5, goal: { ne: 28, se: 8 } });
    const b = sim.addAgent({ position: { x: 28.5, y: 8.5 }, radius: 0.4, maxSpeed: 1.5, goal: { ne: 3, se: 8 } });
    let gap = Infinity;
    runUntil(
      sim,
      () => {
        gap = Math.min(gap, minGap(sim));
        return sim.hasArrived(a) && sim.hasArrived(b);
      },
      1500,
    );
    expect(sim.hasArrived(a) && sim.hasArrived(b)).toBe(true);
    expect(gap).toBeGreaterThan(-1e-6);
  });

  it('keeps crossing streams apart', { timeout: 20_000 }, () => {
    const sim = orcaSim();
    const ids: number[] = [];
    for (let k = 0; k < 6; k++) {
      ids.push(
        sim.addAgent({ position: { x: 3.5, y: 13.5 + k }, radius: 0.35, maxSpeed: 1.5, goal: { ne: 28, se: 13 + k } }),
      );
      ids.push(
        sim.addAgent({ position: { x: 13.5 + k, y: 3.5 }, radius: 0.35, maxSpeed: 1.5, goal: { ne: 13 + k, se: 28 } }),
      );
    }
    let gap = Infinity;
    runUntil(
      sim,
      () => {
        gap = Math.min(gap, minGap(sim));
        return ids.every(id => sim.hasArrived(id));
      },
      3000,
    );
    expect(ids.every(id => sim.hasArrived(id))).toBe(true);
    expect(gap).toBeGreaterThan(-0.02);
  });

  it('lets a crowd through a door one cell wide at full pace', { timeout: 20_000 }, () => {
    const rows = Array.from({ length: 16 }, (_, se) =>
      Array.from({ length: 32 }, (_, ne) =>
        ne === 0 || se === 0 || ne === 31 || se === 15 || (ne === 16 && se !== 7) ? '#' : '.',
      ).join(''),
    );
    const sim = simulation(worldFromRows(rows, 8), { ...crowdPresets.orca(), neighborRadius: 6 });
    let seed = 1;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const ids = Array.from({ length: 30 }, () =>
      sim.addAgent({
        position: { x: 2 + random() * 11, y: 2 + random() * 12 },
        radius: 0.35,
        maxSpeed: 1.5,
        goal: { ne: 26, se: 7 },
      }),
    );
    const passed = runUntil(sim, () => ids.every(id => sim.getPosition(id).x > 17), 2000);
    expect(passed).toBeLessThan(700);
  });

  it('validates and changes its options live', () => {
    const solver = new OrcaSolver();
    expect(solver.options).toEqual({ timeHorizon: 2, obstacleTimeHorizon: 0 });
    solver.configure({ timeHorizon: 4 });
    expect(solver.options).toEqual({ timeHorizon: 4, obstacleTimeHorizon: 0 });
    solver.configure({ obstacleTimeHorizon: 0.5 });
    expect(solver.options).toEqual({ timeHorizon: 4, obstacleTimeHorizon: 0.5 });
    expect(() => solver.configure({ timeHorizon: 0 })).toThrow(RangeError);
    expect(() => solver.configure({ obstacleTimeHorizon: -1 })).toThrow(RangeError);
    expect(() => solver.configure({ timeHorizon: 5, obstacleTimeHorizon: -1 })).toThrow(RangeError);
    expect(() => new OrcaSolver({ timeHorizon: Number.NaN })).toThrow(RangeError);
    expect(solver.options).toEqual({ timeHorizon: 4, obstacleTimeHorizon: 0.5 });
  });
});
