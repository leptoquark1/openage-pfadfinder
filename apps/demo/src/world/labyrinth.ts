import { COST_IMPASSABLE, COST_MIN } from '@leptoquark1/openage-pfadfinder';

/** Chance a carved maze passage grows a second lane (two-cell-wide corridor). */
const MAZE_WIDEN_CHANCE = 0.25;
/** Chance a maze dead end is opened into a neighboring corridor (braiding). */
const MAZE_BRAID_CHANCE = 0.5;
/** Share of maze lattice cells that becomes open rooms. */
const MAZE_ROOM_DENSITY = 0.03;
/** Lattice cells per room edge — a room spans `2 * extent - 1` cells. */
const MAZE_ROOM_MIN = 2;
const MAZE_ROOM_MAX = 3;

const NEIGHBOR_OFFSETS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const;

export interface LabyrinthCell {
  readonly ne: number;
  readonly se: number;
}

export interface LabyrinthArea {
  readonly costs: Uint8Array;
  readonly cols: number;
  readonly viewCols: number;
  readonly viewRows: number;
}

const randomBelow = (limit: number) => Math.floor(Math.random() * limit);

const latticeSize = (viewSize: number) => Math.floor((viewSize - 1) / 2);

const nearestLattice = (v: number, size: number) => Math.min(Math.max(v % 2 === 1 ? v : v - 1, 1), size * 2 - 1);

export const fitsLabyrinth = (viewCols: number, viewRows: number): boolean =>
  latticeSize(viewCols) >= 1 && latticeSize(viewRows) >= 1;

export function generateLabyrinth(area: LabyrinthArea, keptCells: readonly LabyrinthCell[]): void {
  const carver = new LabyrinthCarver(area);
  carver.fillViewWithWalls();
  carver.carveCorridors();
  carver.carveRooms();
  carver.braidDeadEnds();
  for (const cell of keptCells) {
    carver.connect(cell);
  }
}

class LabyrinthCarver {
  private readonly area: LabyrinthArea;
  private readonly mazeW: number;
  private readonly mazeH: number;

  constructor(area: LabyrinthArea) {
    this.area = area;
    this.mazeW = latticeSize(area.viewCols);
    this.mazeH = latticeSize(area.viewRows);
  }

  // Everything in view is wall first; cells past the view stay free, so a
  // widened window shows open ground instead of a wall band.
  fillViewWithWalls(): void {
    const { costs, cols, viewCols, viewRows } = this.area;
    costs.fill(COST_MIN);
    for (let se = 0; se < viewRows; se++) {
      costs.fill(COST_IMPASSABLE, se * cols, se * cols + viewCols);
    }
  }

  carveCorridors(): void {
    const visited = new Uint8Array(this.mazeW * this.mazeH);
    const start = randomBelow(visited.length);
    visited[start] = 1;
    this.carveLattice(start);

    const stack: number[] = [start];
    while (stack.length > 0) {
      const current = stack[stack.length - 1]!;
      const candidates = this.unvisitedNeighbors(current, visited);
      if (candidates.length === 0) {
        stack.pop();
        continue;
      }
      const next = candidates[randomBelow(candidates.length)]!;
      visited[next] = 1;
      this.carveLattice(next);
      this.carvePassage(current, next);
      stack.push(next);
    }
  }

  carveRooms(): void {
    const rooms = Math.floor(this.mazeW * this.mazeH * MAZE_ROOM_DENSITY);
    for (let r = 0; r < rooms; r++) {
      const extent = MAZE_ROOM_MIN + randomBelow(MAZE_ROOM_MAX - MAZE_ROOM_MIN + 1);
      const ne = 2 * randomBelow(this.mazeW - extent + 1);
      const se = 2 * randomBelow(this.mazeH - extent + 1);
      this.carveSquare(ne, se, 2 * extent - 1);
    }
  }

  // Braiding: a dead-end lattice cell opens one wall towards a free
  // neighbor, turning dangling corridors into loops.
  braidDeadEnds(): void {
    for (let idx = 0; idx < this.mazeW * this.mazeH; idx++) {
      const { ne, se } = this.latticeCell(idx);
      const exits = NEIGHBOR_OFFSETS.filter(([dn, ds]) => this.isFree(ne + dn, se + ds));
      if (exits.length > 1 || Math.random() >= MAZE_BRAID_CHANCE) {
        continue;
      }
      const options = NEIGHBOR_OFFSETS.filter(([dn, ds]) => this.isFree(ne + dn * 2, se + ds * 2));
      if (options.length > 0) {
        const [dn, ds] = options[randomBelow(options.length)]!;
        this.carve(ne + dn, se + ds);
      }
    }
  }

  // Objects keep their footing: their cells and direct neighbors stay
  // free, and each such pocket gets an L-shaped, 4-connected passage to
  // the nearest lattice cell. Every lattice cell is on the DFS tree, so
  // that connects the pocket to every other one — also near the right and
  // bottom edges, where the lattice stops short of the last column or row.
  connect({ ne, se }: LabyrinthCell): void {
    if (!this.inView(ne, se)) {
      return;
    }
    this.carve(ne, se);
    for (const [dn, ds] of NEIGHBOR_OFFSETS) {
      this.carve(ne + dn, se + ds);
    }
    const toNe = nearestLattice(ne, this.mazeW);
    const toSe = nearestLattice(se, this.mazeH);
    for (let n = Math.min(ne, toNe); n <= Math.max(ne, toNe); n++) {
      this.carve(n, se);
    }
    for (let s = Math.min(se, toSe); s <= Math.max(se, toSe); s++) {
      this.carve(toNe, s);
    }
  }

  private inView(ne: number, se: number): boolean {
    return ne >= 0 && se >= 0 && ne < this.area.viewCols && se < this.area.viewRows;
  }

  private isFree(ne: number, se: number): boolean {
    return this.inView(ne, se) && this.area.costs[ne + se * this.area.cols] === COST_MIN;
  }

  private carve(ne: number, se: number): void {
    if (this.inView(ne, se)) {
      this.area.costs[ne + se * this.area.cols] = COST_MIN;
    }
  }

  private carveSquare(fromNe: number, fromSe: number, size: number): void {
    for (let se = fromSe; se < fromSe + size; se++) {
      for (let ne = fromNe; ne < fromNe + size; ne++) {
        this.carve(ne, se);
      }
    }
  }

  private latticeCell(idx: number): LabyrinthCell {
    return { ne: (idx % this.mazeW) * 2 + 1, se: Math.floor(idx / this.mazeW) * 2 + 1 };
  }

  private carveLattice(idx: number): void {
    const { ne, se } = this.latticeCell(idx);
    this.carve(ne, se);
  }

  private unvisitedNeighbors(idx: number, visited: Uint8Array): number[] {
    const i = idx % this.mazeW;
    const j = Math.floor(idx / this.mazeW);
    return NEIGHBOR_OFFSETS.filter(([di, dj]) => {
      const inLattice = i + di >= 0 && i + di < this.mazeW && j + dj >= 0 && j + dj < this.mazeH;
      return inLattice && !visited[idx + di + dj * this.mazeW];
    }).map(([di, dj]) => idx + di + dj * this.mazeW);
  }

  private carvePassage(from: number, to: number): void {
    const a = this.latticeCell(from);
    const b = this.latticeCell(to);
    const ne = (a.ne + b.ne) / 2;
    const se = (a.se + b.se) / 2;
    this.carve(ne, se);

    if (Math.random() < MAZE_WIDEN_CHANCE) {
      const horizontal = a.se === b.se;
      const offNe = horizontal ? 0 : 1;
      const offSe = horizontal ? 1 : 0;
      this.carve(ne - offNe, se - offSe);
      this.carve(ne + offNe, se + offSe);
    }
  }
}
