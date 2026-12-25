import { buildGrid, COST_IMPASSABLE, type Grid, Pathfinder } from '@leptoquark1/openage-pfadfinder';
import type { CostChange } from '@leptoquark1/openage-pfadfinder-crowd';
import { type CellRange, cellsIn, SECTOR_SIZE } from './geometry.js';
import type { MapLayers } from './map-layers.js';
import type { ObstacleSystem } from './obstacle-system.js';

/** Keeps the grid of the library in step with the map layers and the moving obstacles. */
export class GridSync {
  readonly pathfinder = new Pathfinder();
  private readonly layers: MapLayers;
  private readonly obstacles: ObstacleSystem;
  private builtGrid: Grid | null = null;
  private builtSize = { width: 0, height: 0 };
  /** Walls, terrain and moving obstacles merged, the layer sectors are built from. */
  private costs = new Uint8Array(0);
  /** Cells changed since the last sync. */
  private dirty: CellRange | null = null;
  /** True when the next sync must rebuild the whole grid, not just dirty sectors. */
  private outdated = true;

  constructor(layers: MapLayers, obstacles: ObstacleSystem) {
    this.layers = layers;
    this.obstacles = obstacles;
  }

  get grid(): Grid | null {
    return this.builtGrid;
  }

  get needsBuild(): boolean {
    return this.outdated && this.layers.cols > 0;
  }

  get hasChanges(): boolean {
    return this.dirty !== null;
  }

  requestBuild(): void {
    this.outdated = true;
  }

  markDirty(range: CellRange): void {
    this.dirty = this.dirty ? union(this.dirty, range) : range;
  }

  /** Replaces the previous grid, which has the same id; routes planned on it are dropped with it. */
  build(): void {
    this.outdated = false;
    this.dirty = null;
    this.builtSize = { width: this.layers.cols, height: this.layers.rows };
    this.costs = new Uint8Array(this.layers.cols * this.layers.rows);
    this.restamp(this.layers.allCells);
    this.builtGrid = buildGrid(this.costs, this.builtSize, SECTOR_SIZE);
    this.pathfinder.addGrid(this.builtGrid);
  }

  /** The current costs of every cell in the dirty sectors. */
  takeChanges(): CostChange[] {
    if (!this.dirty) {
      return [];
    }
    const sectors = wholeSectors(this.dirty);
    this.dirty = null;
    this.restamp(sectors);
    return cellsIn(sectors).map(({ ne, se }) => ({ ne, se, cost: this.costs[ne + se * this.builtSize.width]! }));
  }

  copyGrid(): Grid {
    return buildGrid(this.costs.slice(), this.builtSize, SECTOR_SIZE);
  }

  /** Clears a cell range to the walls and terrain, then stamps every obstacle that intersects it. */
  private restamp(range: CellRange): void {
    const { width } = this.builtSize;
    for (const cell of cellsIn(range)) {
      this.costs[cell.ne + cell.se * width] = this.layers.groundCostAt(cell);
    }
    for (const { ne, se } of this.obstacles.cellsCoveredWithin(range)) {
      this.costs[ne + se * width] = COST_IMPASSABLE;
    }
  }
}

function union(a: CellRange, b: CellRange): CellRange {
  return {
    minNe: Math.min(a.minNe, b.minNe),
    maxNe: Math.max(a.maxNe, b.maxNe),
    minSe: Math.min(a.minSe, b.minSe),
    maxSe: Math.max(a.maxSe, b.maxSe),
  };
}

function wholeSectors({ minNe, maxNe, minSe, maxSe }: CellRange): CellRange {
  const firstCell = (cell: number) => Math.floor(cell / SECTOR_SIZE) * SECTOR_SIZE;
  const lastCell = (cell: number) => firstCell(cell) + SECTOR_SIZE - 1;
  return { minNe: firstCell(minNe), maxNe: lastCell(maxNe), minSe: firstCell(minSe), maxSe: lastCell(maxSe) };
}
