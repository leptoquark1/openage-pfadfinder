import { COST_IMPASSABLE, COST_MIN, type Waypoint } from '@leptoquark1/openage-pfadfinder';
import { CELL_SIZE, type CellRange, cellsIn, cellsUnderBox, intersect, neighborsOf, SECTOR_SIZE } from './geometry.js';
import { fitsLabyrinth, generateLabyrinth } from './labyrinth.js';
import { type ScatterKeeps, scatterWalls } from './scatter.js';
import { mapCell, mapChar } from './share.js';

/** The painted map: walls and terrain, on whole sectors around a view measured in cells. */
export class MapLayers {
  private colCount = 0;
  private rowCount = 0;
  private viewColCount = 0;
  private viewRowCount = 0;
  private wallLayer = new Uint8Array(0);
  /**
   * The cost of each cell while no wall stands on it, `COST_MIN` for free
   * ground. Kept apart from the walls, so a wall painted on terrain, a
   * labyrinth or a scatter leaves the terrain underneath.
   */
  private terrainLayer = new Uint8Array(0);
  /** Impassable cells in `wallLayer`, kept in step with every write to it. */
  private walls = 0;
  /**
   * Wall layer right after the active labyrinth was generated, so
   * `removeLabyrinth()` can tell its walls from later edits. null while no
   * labyrinth is active.
   */
  private labyrinth: Uint8Array | null = null;

  get cols(): number {
    return this.colCount;
  }

  get rows(): number {
    return this.rowCount;
  }

  get viewCols(): number {
    return this.viewColCount;
  }

  get viewRows(): number {
    return this.viewRowCount;
  }

  get wallCosts(): Uint8Array {
    return this.wallLayer;
  }

  get terrainCosts(): Uint8Array {
    return this.terrainLayer;
  }

  get wallCount(): number {
    return this.walls;
  }

  get allCells(): CellRange {
    return { minNe: 0, maxNe: this.colCount - 1, minSe: 0, maxSe: this.rowCount - 1 };
  }

  /** Rounds up to whole sectors and carries walls, terrain and the labyrinth over; new cells are free. */
  resize(viewCols: number, viewRows: number): void {
    this.viewColCount = viewCols;
    this.viewRowCount = viewRows;
    const cols = Math.max(1, Math.ceil(viewCols / SECTOR_SIZE)) * SECTOR_SIZE;
    const rows = Math.max(1, Math.ceil(viewRows / SECTOR_SIZE)) * SECTOR_SIZE;
    if (cols === this.colCount && rows === this.rowCount) {
      return;
    }
    const resized = (layer: Uint8Array) => resizeLayer(layer, this.colCount, this.rowCount, cols, rows);
    this.wallLayer = resized(this.wallLayer);
    this.terrainLayer = resized(this.terrainLayer);
    this.labyrinth = this.labyrinth && resized(this.labyrinth);
    this.colCount = cols;
    this.rowCount = rows;
    this.recountWalls();
  }

  clear(): void {
    this.wallLayer.fill(COST_MIN);
    this.terrainLayer.fill(COST_MIN);
    this.walls = 0;
    this.labyrinth = null;
  }

  cellAt(px: number, py: number): Waypoint | null {
    const cell = { ne: Math.floor(px / CELL_SIZE), se: Math.floor(py / CELL_SIZE) };
    return this.contains(cell) ? cell : null;
  }

  contains({ ne, se }: Waypoint): boolean {
    return ne >= 0 && se >= 0 && ne < this.colCount && se < this.rowCount;
  }

  isInView({ ne, se }: Waypoint): boolean {
    return ne >= 0 && se >= 0 && ne < this.viewColCount && se < this.viewRowCount;
  }

  isWall({ ne, se }: Waypoint): boolean {
    return this.wallLayer[ne + se * this.colCount] === COST_IMPASSABLE;
  }

  hasWallUnderBox(px: number, py: number, size: number): boolean {
    return cellsIn(intersect(cellsUnderBox(px, py, size), this.allCells)).some(cell => this.isWall(cell));
  }

  terrainCostAt({ ne, se }: Waypoint): number {
    return this.terrainLayer[ne + se * this.colCount]!;
  }

  /** Cost of a cell without moving obstacles: impassable past the view, else its wall, else its terrain. */
  groundCostAt(cell: Waypoint): number {
    return !this.isInView(cell) || this.isWall(cell) ? COST_IMPASSABLE : this.terrainCostAt(cell);
  }

  setWall(cell: Waypoint, wall: boolean): boolean {
    if (this.isWall(cell) === wall) {
      return false;
    }
    this.wallLayer[cell.ne + cell.se * this.colCount] = wall ? COST_IMPASSABLE : COST_MIN;
    this.walls += wall ? 1 : -1;
    return true;
  }

  setTerrain(cell: Waypoint, cost: number): boolean {
    if (this.terrainCostAt(cell) === cost) {
      return false;
    }
    this.terrainLayer[cell.ne + cell.se * this.colCount] = cost;
    return true;
  }

  isPainted(): boolean {
    return this.walls > 0 || this.terrainLayer.some(cost => cost !== COST_MIN);
  }

  canFitLabyrinth(): boolean {
    return fitsLabyrinth(this.viewColCount, this.viewRowCount);
  }

  generateLabyrinth(keptCells: readonly Waypoint[]): void {
    const { colCount: cols, viewColCount: viewCols, viewRowCount: viewRows } = this;
    generateLabyrinth({ costs: this.wallLayer, cols, viewCols, viewRows }, keptCells);
    this.labyrinth = this.wallLayer.slice();
    this.recountWalls();
  }

  hasLabyrinth(): boolean {
    return this.labyrinth !== null;
  }

  /**
   * Undo the active labyrinth: every cell it walled that is still a wall
   * turns free. Walls painted or scattered since onto cells the labyrinth
   * left free stay.
   */
  removeLabyrinth(): void {
    const labyrinth = this.labyrinth;
    this.labyrinth = null;
    this.wallLayer.forEach((cost, idx) => {
      if (cost === COST_IMPASSABLE && labyrinth?.[idx] === COST_IMPASSABLE) {
        this.wallLayer[idx] = COST_MIN;
      }
    });
    this.recountWalls();
  }

  scatterWalls(keeps: ScatterKeeps): CellRange {
    const view = { minNe: 0, maxNe: this.viewColCount - 1, minSe: 0, maxSe: this.viewRowCount - 1 };
    const rewritten = scatterWalls({ costs: this.wallLayer, cols: this.colCount, view }, keeps);
    this.recountWalls();
    return rewritten;
  }

  exportRows(): string[] {
    return Array.from({ length: this.rowCount }, (_, se) =>
      Array.from({ length: this.colCount }, (_, ne) =>
        mapChar(this.isWall({ ne, se }), this.terrainCostAt({ ne, se })),
      ).join(''),
    );
  }

  importRows(rows: readonly string[]): void {
    this.clear();
    rows.slice(0, this.rowCount).forEach((row, se) => {
      [...row.slice(0, this.colCount)].forEach((char, ne) => {
        const { wall, terrainCost } = mapCell(char);
        this.wallLayer[ne + se * this.colCount] = wall ? COST_IMPASSABLE : COST_MIN;
        this.terrainLayer[ne + se * this.colCount] = terrainCost ?? COST_MIN;
      });
    });
    this.recountWalls();
  }

  /** Nearest cell that is not blocked, by breadth-first search; `from` itself when it is free. */
  nearestFreeCell(from: Waypoint, isBlocked: (cell: Waypoint) => boolean): Waypoint | null {
    if (!isBlocked(from)) {
      return from;
    }
    const visited = new Set<number>([from.ne + from.se * this.colCount]);
    const queue: Waypoint[] = [from];
    for (const cell of queue) {
      for (const neighbor of neighborsOf(cell)) {
        const key = neighbor.ne + neighbor.se * this.colCount;
        if (!this.contains(neighbor) || visited.has(key)) {
          continue;
        }
        if (!isBlocked(neighbor)) {
          return neighbor;
        }
        visited.add(key);
        queue.push(neighbor);
      }
    }
    return null;
  }

  private recountWalls(): void {
    this.walls = this.wallLayer.reduce((walls, cost) => (cost === COST_IMPASSABLE ? walls + 1 : walls), 0);
  }
}

function resizeLayer(
  layer: Uint8Array,
  oldCols: number,
  oldRows: number,
  cols: number,
  rows: number,
): Uint8Array<ArrayBuffer> {
  const next = new Uint8Array(cols * rows).fill(COST_MIN);
  const copyCols = Math.min(cols, oldCols);
  for (let y = 0; y < Math.min(rows, oldRows); y++) {
    next.set(layer.subarray(y * oldCols, y * oldCols + copyCols), y * cols);
  }
  return next;
}
