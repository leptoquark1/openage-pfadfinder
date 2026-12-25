import { COST_IMPASSABLE, COST_MAX, COST_MIN, Grid } from '@leptoquark1/openage-pfadfinder';
import { describe, expect, it, vi } from 'vitest';
import { DensityCostModel } from '../src/congestion/density-cost.ts';
import { DensityField } from '../src/congestion/density-field.ts';
import { GridNavigation } from '../src/navigation.ts';
import { SnapshotError, SnapshotReader, SnapshotWriter } from '../src/snapshot.ts';
import { contextOf, openWorld, simulation, worldFromRows } from './helpers.ts';

function readerOf(write: (writer: SnapshotWriter) => void): SnapshotReader {
  const writer = new SnapshotWriter();
  write(writer);
  return new SnapshotReader(writer.finish());
}

describe('DensityField', () => {
  it('splats bilinearly and conserves the mass, also at the border', () => {
    const field = new DensityField(8, 8, 1, 0);
    field.splat(2, 3);
    field.splat(0.1, 0.1);
    field.update();
    expect(field.at(1, 2)).toBeCloseTo(0.25);
    expect(field.at(2, 3)).toBeCloseTo(0.25);
    expect(field.at(0, 0)).toBeCloseTo(1);
    expect(field.total()).toBeCloseTo(2);
    expect(field.at(-1, 0)).toBe(0);
  });

  it('smooths with a time constant independent of the timestep', () => {
    for (const dt of [1 / 10, 1 / 60]) {
      const field = new DensityField(4, 4, dt, 2);
      for (let t = 0; t < Math.round(1 / dt); t++) {
        field.splat(1.5, 1.5);
        field.update();
      }
      expect(field.at(1, 1)).toBeCloseTo(1 - Math.exp(-0.5), 5);
    }
  });

  it('forgets empty cells', () => {
    const field = new DensityField(4, 4, 1, 0.1);
    field.splat(1.5, 1.5);
    field.update();
    expect(field.activeCells().count).toBe(1);
    field.update();
    expect(field.at(1, 1)).toBe(0);
    expect(field.activeCells().count).toBe(0);
    field.splat(1.5, 1.5);
    field.update();
    field.clear();
    expect(field.total()).toBe(0);
  });

  it('restores more cells than its initial capacity', () => {
    const field = new DensityField(16, 16, 1, 0);
    for (let c = 0; c < 256; c++) {
      field.splat((c % 16) + 0.5, Math.floor(c / 16) + 0.5, c + 1);
    }
    field.update();
    const copy = new DensityField(16, 16, 1, 0);
    copy.loadState(readerOf(writer => field.saveState(writer)));
    expect(copy.activeCells().count).toBe(256);
    expect(copy.at(15, 15)).toBe(256);
    expect(copy.total()).toBe(field.total());
  });

  it('rejects a broken snapshot', () => {
    const load = (cells: number[], densities: number[]) => () =>
      new DensityField(4, 4, 1, 0).loadState(
        readerOf(writer => {
          writer.numbers(cells);
          writer.numbers(densities);
        }),
      );
    expect(load([1, 2], [1])).toThrow(SnapshotError);
    expect(load([1, 2], [1])).toThrow(/differ in length/);
    for (const cell of [-1, 16, Number.NaN]) {
      expect(load([cell], [1])).toThrow(SnapshotError);
      expect(load([cell], [1])).toThrow(/outside the map/);
    }
  });
});

function attachedModel(grid: Grid) {
  const model = new DensityCostModel({ smoothingTime: 0, freeDensity: 0, commitInterval: 1 / 20 });
  const navigation = new GridNavigation(grid);
  model.attach(grid, navigation, 1 / 20);
  return { model, navigation };
}

function bottlenecks(jam: number, congestion: DensityCostModel | null) {
  const rows: string[] = [];
  for (let y = 0; y < 16; y++) {
    rows.push(`........${y === 3 || y === 12 ? '.' : '#'}.......`);
  }
  const world = worldFromRows(rows, 16);
  const sim = simulation(world, { congestion });
  for (let a = 0; a < jam; a++) {
    sim.addAgent({ position: { x: 5.5 + (a % 4) * 0.8, y: 2.3 + Math.floor(a / 4) * 0.8 }, radius: 0.35, maxSpeed: 1 });
  }
  for (let t = 0; t < 100; t++) {
    sim.step();
  }
  const path = world.pathfinder.getPath({ gridId: 0, start: { ne: 1, se: 3 }, target: { ne: 14, se: 3 } });
  const gapY = Math.max(...path.waypoints.map(p => p.se));
  return { world, sim, gapY };
}

describe('DensityCostModel', () => {
  it('sends a new route through the other bottleneck of the sector when one is jammed', () => {
    expect(bottlenecks(12, null).gapY).toBe(3);
    expect(bottlenecks(12, new DensityCostModel()).gapY).toBe(12);
  });

  it('writes surcharges with hysteresis and a dwell time, not every tick', () => {
    const model = new DensityCostModel();
    const { world, sim } = bottlenecks(12, model);
    const field = world.grid.getSectorAt(0, 0)!.getCostField();
    const v0 = field.getVersion();
    expect(model.surchargeAt(6, 3)).toBeGreaterThan(0);
    for (let t = 0; t < 100; t++) {
      sim.step();
    }
    expect(field.getVersion() - v0).toBeLessThanOrEqual(5);
  });

  it('never touches impassable cells and never makes a passable one impassable', () => {
    const model = new DensityCostModel({ maxSurcharge: 254, costPerDensity: 254, freeDensity: 0, maxStep: 254 });
    const { world, sim } = bottlenecks(12, model);
    for (let t = 0; t < 60; t++) {
      sim.step();
    }
    const costs = world.grid.getSectorAt(0, 0)!.getCostField().getCosts();
    for (let c = 0; c < costs.length; c++) {
      expect(costs[c] === COST_IMPASSABLE).toBe(world.costs[c] === COST_IMPASSABLE);
      expect(costs[c]).toBeLessThanOrEqual(costs[c] === COST_IMPASSABLE ? COST_IMPASSABLE : COST_MAX);
    }
    expect(model.surchargeAt(8, 0)).toBe(0);
  });

  it('lets the surcharge fade once the crowd is gone', () => {
    const model = new DensityCostModel();
    const { sim } = bottlenecks(12, model);
    expect(model.surchargeAt(6, 3)).toBeGreaterThan(0);
    for (const id of [...Array(12).keys()]) {
      sim.removeAgent(id);
    }
    for (let t = 0; t < 400; t++) {
      sim.step();
    }
    expect(model.surchargeAt(6, 3)).toBe(0);
    expect(model.baseCostAt(6, 3)).toBe(COST_MIN);
  });

  it('keeps base costs and surcharges apart through applyTerrain', () => {
    const model = new DensityCostModel();
    const { world, sim } = bottlenecks(12, model);
    const s = model.surchargeAt(6, 3);
    expect(s).toBeGreaterThan(0);
    sim.applyTerrain([
      { ne: 6, se: 3, cost: 10 },
      { ne: 7, se: 9, cost: COST_IMPASSABLE },
      { ne: 99, se: 99, cost: 1 },
    ]);
    const field = world.grid.getSectorAt(0, 0)!.getCostField();
    expect(model.baseCostAt(6, 3)).toBe(10);
    expect(field.getCost(6, 3)).toBe(10 + model.surchargeAt(6, 3));
    expect(field.getCost(7, 9)).toBe(COST_IMPASSABLE);
    sim.dispose();
    expect(field.getCost(6, 3)).toBe(10);
    expect(field.getCost(7, 9)).toBe(COST_IMPASSABLE);
    expect(field.getCost(6, 4)).toBe(COST_MIN);
  });

  it('rejects invalid terrain changes before any of them applies', () => {
    const model = new DensityCostModel();
    const { world, sim } = bottlenecks(12, model);
    const costs = () => world.grid.getSectors().map(sector => [...sector.getCostField().getCosts()]);
    const before = costs();
    for (const invalid of [
      { ne: 6, se: 3, cost: 300 },
      { ne: 6, se: 3, cost: -1 },
      { ne: 6, se: 3, cost: 1.5 },
      { ne: 6.5, se: 3, cost: 1 },
      { ne: 6, se: Number.NaN, cost: 1 },
    ]) {
      expect(() => sim.applyTerrain([{ ne: 6, se: 3, cost: 10 }, invalid])).toThrow(RangeError);
      expect(model.baseCostAt(6, 3)).toBe(COST_MIN);
      expect(costs()).toEqual(before);
    }
  });

  it('takes over terrain changed behind its back and reports it unsafe', () => {
    const model = new DensityCostModel();
    const { world, sim } = bottlenecks(12, model);
    const field = world.grid.getSectorAt(0, 0)!.getCostField();
    world.grid.updateCosts([{ ne: 2, se: 12, cost: COST_IMPASSABLE }]);
    for (let t = 0; t < 20; t++) {
      sim.step();
    }
    expect(model.baseCostAt(2, 12)).toBe(COST_IMPASSABLE);
    sim.dispose();
    expect(field.getCost(2, 12)).toBe(COST_IMPASSABLE);
    expect(field.getCost(6, 3)).toBe(COST_MIN);
  });

  it('reports nothing outside the map or before it is attached', () => {
    const model = new DensityCostModel();
    expect(model.field).toBeUndefined();
    expect(model.surchargeAt(0, 0)).toBe(0);
    expect(model.baseCostAt(0, 0)).toBe(COST_IMPASSABLE);
    const sim = simulation(openWorld(16, 16), { congestion: model });
    expect(sim.density).toBe(model.field);
    expect(model.baseCostAt(-1, 0)).toBe(COST_IMPASSABLE);
    expect(model.baseCostAt(3, 3)).toBe(COST_MIN);
  });

  it('reports a sector as changed when its terrain changed behind its back, not for a change without effect', () => {
    const model = new DensityCostModel();
    const { world } = bottlenecks(12, model);
    const change = { ne: 2, se: 12, cost: 10 };
    world.grid.updateCosts([change]);
    expect(model.applyTerrain([change])).toEqual(new Set([0]));
    expect(model.applyTerrain([change])).toEqual(new Set());
    expect(model.baseCostAt(2, 12)).toBe(10);
  });

  it('writes no costs for crowding on a sector missing from the grid', () => {
    const { model } = attachedModel(new Grid(0, { width: 2, height: 1 }, openWorld(8, 8).grid.getSectors()));
    const { ctx } = contextOf([{ x: 8, y: 4.5 }]);
    model.observe(ctx);
    expect(model.field!.at(8, 4)).toBeCloseTo(0.5);
    expect(model.commit(ctx)).toEqual({ stale: new Set([0]), unsafe: new Set() });
    expect(model.surchargeAt(7, 4)).toBeGreaterThan(0);
    expect(model.surchargeAt(8, 4)).toBe(0);
    expect(model.baseCostAt(8, 4)).toBe(COST_IMPASSABLE);
  });

  it('skips a sector id the grid does not know', () => {
    const { model, navigation } = attachedModel(openWorld(8, 8).grid);
    vi.spyOn(navigation, 'sectorAt').mockReturnValue(99);
    const { ctx } = contextOf([{ x: 4.5, y: 4.5 }]);
    model.observe(ctx);
    expect(model.commit(ctx)).toEqual({ stale: new Set(), unsafe: new Set() });
  });

  it('rejects a snapshot of another grid', () => {
    const load = (id: number, base: Uint8Array, surcharge: Uint8Array) => () =>
      attachedModel(openWorld(8, 8).grid).model.loadState(
        readerOf(writer => {
          writer.numbers([]);
          writer.numbers([]);
          writer.number(1);
          writer.numbers([id, 0, 0]);
          writer.byteArray(base);
          writer.byteArray(surcharge);
        }),
      );
    const open = new Uint8Array(64).fill(COST_MIN);
    const walled = open.with(5, COST_IMPASSABLE);
    const noSurcharge = new Uint8Array(64);
    expect(load(0, open, noSurcharge)).not.toThrow();
    expect(load(99, open, noSurcharge)).toThrow(SnapshotError);
    expect(load(99, open, noSurcharge)).toThrow(/no sector 99/);
    expect(load(0, open.slice(1), noSurcharge)).toThrow(/differs in size/);
    expect(load(0, open, noSurcharge.slice(1))).toThrow(/differs in size/);
    expect(load(0, walled, noSurcharge)).toThrow(/walls of sector 0 differ/);
  });
});
