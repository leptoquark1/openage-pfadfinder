import { COST_IMPASSABLE, COST_MIN } from '@leptoquark1/openage-pfadfinder';
import { describe, expect, it } from 'vitest';
import { CROWD_TIMESTEP } from '../src/world/crowd.js';
import {
  BRUSH_RADIUS,
  BRUSH_STEP,
  CLIFF_STEEPNESS,
  generateHills,
  HEIGHT_MAX,
  isCliff,
  SLOPE_COST_MAX,
  SLOPE_FREE,
  slopeSurcharge,
  steepness,
} from '../src/world/elevation.js';
import { terrainById } from '../src/world/terrain.js';
import { CELL_SIZE, terrainSpeedFactor, World } from '../src/world/world.js';

const px = (cell: number) => cell * CELL_SIZE + CELL_SIZE / 2;

function gridCost(world: World, ne: number, se: number): number {
  const sector = world.getGrid()!.getSectorAt(ne, se)!;
  const origin = sector.getPosition();
  return sector.getCostField().getCost(ne - origin.x * 8, se - origin.y * 8);
}

function heightsOf(cols: number, rows: number, height: (ne: number, se: number) => number): Float32Array {
  return Float32Array.from({ length: cols * rows }, (_, idx) => height(idx % cols, Math.floor(idx / cols)));
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function maxSteepness(heights: Float32Array, cols: number, rows: number): number {
  let steepest = 0;
  for (let se = 0; se < rows; se++) {
    for (let ne = 0; ne < cols; ne++) {
      steepest = Math.max(steepest, steepness(heights, cols, rows, ne, se));
    }
  }
  return steepest;
}

describe('slope cost', () => {
  it('adds nothing up to the free steepness and the full surcharge at the cliff threshold', () => {
    expect(slopeSurcharge(0)).toBe(0);
    expect(slopeSurcharge(SLOPE_FREE)).toBe(0);
    expect(slopeSurcharge(CLIFF_STEEPNESS)).toBe(SLOPE_COST_MAX);
    expect(isCliff(CLIFF_STEEPNESS)).toBe(false);
    expect(isCliff(CLIFF_STEEPNESS + 0.01)).toBe(true);
  });

  it('keeps gentle ground free and charges a ramp by its steepness, on top of terrain', () => {
    const world = new World();
    world.resize(16, 16);
    world.setHeights(heightsOf(16, 16, (ne, se) => (se < 8 ? ne * 0.125 : ne * 0.5)));
    world.paintTerrain(px(5), px(12), 'mud');
    world.step(0, 100);

    const rampCost = COST_MIN + slopeSurcharge(0.5);
    expect(rampCost).toBe(3);
    expect(gridCost(world, 5, 2)).toBe(COST_MIN);
    expect(gridCost(world, 5, 11)).toBe(rampCost);
    expect(gridCost(world, 5, 12)).toBe(terrainById('mud').cost + slopeSurcharge(0.5));
  });
});

describe('cliffs', () => {
  it('make both cells of a steep step impassable and block placement, but not terrain', () => {
    const world = new World();
    world.resize(16, 16);
    world.setHeights(heightsOf(16, 16, ne => (ne < 8 ? 0 : 2)));
    world.setTargetAt(px(14), px(14));
    world.step(0, 100);

    expect(gridCost(world, 7, 4)).toBe(COST_IMPASSABLE);
    expect(gridCost(world, 8, 4)).toBe(COST_IMPASSABLE);
    expect(gridCost(world, 6, 4)).toBe(COST_MIN);
    expect(world.canPlaceTarget(px(7), px(4))).toBe(false);
    expect(world.canPlaceMob(px(8), px(4))).toBe(false);
    expect(world.canPlaceTerrain(px(7), px(4))).toBe(true);
  });

  it('send mobs through a gap in a cliff band', () => {
    const world = new World();
    world.resize(16, 16);
    world.setHeights(
      heightsOf(16, 16, (ne, se) => (se < 12 ? (ne < 8 ? 0 : 2) : Math.min(2, Math.max(0, (ne - 4) * 0.25)))),
    );
    world.setTargetAt(px(13), px(2));
    world.addMob(px(2), px(2));
    for (let i = 0; i < 5; i++) {
      world.step(16, 100 + i * 100);
    }

    const mob = world.getMobs()[0]!;
    expect(mob.blocked).toBe(false);
    expect(mob.trace.at(-1)).toEqual({ ne: 13, se: 2 });
    expect(mob.trace.some(cell => world.isCliffCell(cell.ne, cell.se))).toBe(false);
    expect(mob.trace.some(cell => cell.se >= 12)).toBe(true);
  });
});

describe('slope speed', () => {
  it('slows mobs down by the slope cost of the cell they walk on', () => {
    const world = new World();
    world.resize(16, 16);
    for (let se = 0; se < 16; se++) {
      for (let ne = 0; ne < 16; ne++) {
        if (se !== 2) {
          world.paintWall(px(ne), px(se));
        }
      }
    }
    world.setHeights(heightsOf(16, 16, ne => ne * 0.5));
    world.setTargetAt(px(15), px(2));
    world.addMob(px(1), px(2));
    world.step(0, 100);
    const mob = world.getMobs()[0]!;
    for (let i = 0; i < 120; i++) {
      world.step(16, 200 + i * 16);
    }
    const startX = mob.x;
    for (let i = 0; i < 30; i++) {
      world.step(16, 2200 + i * 16);
    }

    const slopeSpeed = mob.speed * terrainSpeedFactor(COST_MIN + slopeSurcharge(0.5));
    expect(Math.abs(mob.x - startX - slopeSpeed * 30 * 0.016)).toBeLessThan(slopeSpeed * CROWD_TIMESTEP + 1);
  });
});

describe('brush', () => {
  it('raises the center by one step with a falloff that ends at the radius', () => {
    const world = new World();
    world.resize(16, 16);
    world.sculptGround(px(8), px(8), 1);
    const heights = world.getHeights();
    const at = (ne: number, se: number) => heights[ne + se * 16]!;

    expect(at(8, 8)).toBeCloseTo(BRUSH_STEP);
    expect(at(9, 8)).toBeGreaterThan(at(10, 8));
    expect(at(9, 8)).toBeLessThan(at(8, 8));
    expect(at(10, 8)).toBeGreaterThan(0);
    expect(at(8 + BRUSH_RADIUS, 8)).toBe(0);
    expect(world.hasHeights()).toBe(true);

    world.sculptGround(px(8), px(8), -1);
    expect(heights.every(height => Math.abs(height) < 1e-6)).toBe(true);
  });

  it('clamps repeated strokes to the height range', () => {
    const world = new World();
    world.resize(16, 16);
    for (let i = 0; i < 100; i++) {
      world.sculptGround(px(8), px(8), 1);
    }
    expect(world.getHeights()[8 + 8 * 16]).toBe(HEIGHT_MAX);
    for (let i = 0; i < 200; i++) {
      world.sculptGround(px(8), px(8), -1);
    }
    expect(world.getHeights().every(height => height === 0)).toBe(true);
    expect(world.hasHeights()).toBe(false);
  });

  it('reaches the grid on the next planning tick', () => {
    const world = new World();
    world.resize(16, 16);
    world.setTargetAt(px(1), px(1));
    world.step(0, 100);
    for (let i = 0; i < 4; i++) {
      world.sculptGround(px(8), px(8), 1);
    }
    world.step(0, 200);

    const expected = COST_MIN + slopeSurcharge(steepness(world.getHeights(), 16, 16, 9, 8));
    expect(expected).toBeGreaterThan(COST_MIN);
    expect(gridCost(world, 9, 8)).toBe(expected);
  });
});

describe('hills generator', () => {
  it.each([1, 2, 3, 42, 1234])('stays in range, has relief and no cliff (seed %i)', seed => {
    const heights = generateHills(64, 48, seededRandom(seed));
    const lowest = Math.min(...heights);
    const highest = Math.max(...heights);
    expect(lowest).toBeGreaterThanOrEqual(0);
    expect(highest).toBeLessThanOrEqual(HEIGHT_MAX);
    expect(highest - lowest).toBeGreaterThan(1);
    expect(maxSteepness(heights, 64, 48)).toBeLessThan(CLIFF_STEEPNESS);
  });
});

describe('height lifecycle', () => {
  it('survives maze, scatter and resize, and goes with flatten and reset', () => {
    const world = new World();
    world.resize(32, 32);
    world.generateHills(seededRandom(7));
    const before = world.getHeights().slice();

    world.generateLabyrinth();
    expect(world.getHeights()).toEqual(before);
    world.removeLabyrinth();
    expect(world.getHeights()).toEqual(before);
    world.setTargetAt(px(16), px(16));
    world.scatterWallsAroundTarget();
    expect(world.getHeights()).toEqual(before);

    world.resize(16, 16);
    expect(world.getHeights()[3 + 3 * 16]).toBe(before[3 + 3 * 32]);
    expect(world.hasHeights()).toBe(true);

    world.flattenGround();
    expect(world.hasHeights()).toBe(false);
    world.generateHills(seededRandom(8));
    expect(world.hasHeights()).toBe(true);
    world.reset();
    expect(world.hasHeights()).toBe(false);
  });
});
