import type { Waypoint } from '@leptoquark1/openage-pfadfinder';
import type { ObstacleView } from './crowd.js';
import { CELL_SIZE, type CellRange, cellsIn, cellsUnderBox, clamp, intersect, type Point } from './geometry.js';
import type { MapLayers } from './map-layers.js';
import type { SharedLayout } from './share.js';

const OBSTACLE_SPEED = 42; // px/s
export const OBSTACLE_SIZE = 26;

/** Endpoints of a patrol route, in canvas pixels. */
export interface PatrolRoute {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/** A free-floating obstacle that bounces around and re-stamps the cost field. */
export interface MovingObstacle {
  x: number;
  y: number;
  angle: number;
  readonly speed: number;
  readonly size: number;
  /** Route the obstacle pendles between; null for free-floating ones. */
  readonly patrol: PatrolRoute | null;
  /** True while the obstacle heads for endpoint B, false back towards A. */
  headingToB: boolean;
}

type CellTest = (cell: Waypoint) => boolean;

/** Moving and patrolling obstacles. Reports every cell range they enter or leave. */
export class ObstacleSystem {
  readonly list: MovingObstacle[] = [];
  private readonly layers: MapLayers;
  private readonly isTarget: CellTest;
  private readonly onCellsChanged: (range: CellRange) => void;
  /** First endpoint of the patrol route being placed — pending until the second click. */
  private anchor: Point | null = null;

  constructor(layers: MapLayers, isTarget: CellTest, onCellsChanged: (range: CellRange) => void) {
    this.layers = layers;
    this.isTarget = isTarget;
    this.onCellsChanged = onCellsChanged;
  }

  get patrolAnchor(): Point | null {
    return this.anchor;
  }

  clear(): void {
    this.list.length = 0;
    this.anchor = null;
  }

  covers({ ne, se }: Waypoint): boolean {
    const left = ne * CELL_SIZE;
    const top = se * CELL_SIZE;
    return this.list.some(({ x, y, size }) => {
      const half = size / 2;
      return x + half >= left && x - half < left + CELL_SIZE && y + half >= top && y - half < top + CELL_SIZE;
    });
  }

  /**
   * True when a cell is impassable to mobs: outside the view, a wall or
   * currently covered by an obstacle. Checked against live positions, because
   * the grid only follows on the planning tick and steering reacts in between.
   */
  isCellBlocked(cell: Waypoint): boolean {
    return !this.layers.isInView(cell) || this.layers.isWall(cell) || this.covers(cell);
  }

  nearestFreeCell(from: Waypoint): Waypoint | null {
    return this.layers.nearestFreeCell(from, cell => this.isCellBlocked(cell));
  }

  cellsCoveredWithin(range: CellRange): Waypoint[] {
    return this.list.flatMap(o => cellsIn(intersect(cellsUnderBox(o.x, o.y, o.size), range)));
  }

  viewsInCells(): ObstacleView[] {
    return this.list.map(o => ({ x: o.x / CELL_SIZE, y: o.y / CELL_SIZE, half: o.size / 2 / CELL_SIZE }));
  }

  at(px: number, py: number): MovingObstacle | null {
    return this.list.find(o => coversPoint(o, px, py)) ?? null;
  }

  canPlace(px: number, py: number, isOccupied: CellTest): boolean {
    return (
      this.layers.cellAt(px, py) !== null &&
      !cellsIn(intersect(cellsUnderBox(px, py, OBSTACLE_SIZE), this.layers.allCells)).some(isOccupied)
    );
  }

  add(px: number, py: number): void {
    this.list.push(createObstacle(px, py, null));
    this.reportCellsUnder(px, py, OBSTACLE_SIZE);
  }

  /** True when an endpoint's obstacle-sized box covers no wall, target or other obstacle. */
  canPlacePatrol(px: number, py: number): boolean {
    if (!this.layers.cellAt(px, py) || this.isBlocked(px, py)) {
      return false;
    }
    return !this.list.some(o => {
      const minDistance = (OBSTACLE_SIZE + o.size) / 2;
      return Math.abs(o.x - px) < minDistance && Math.abs(o.y - py) < minDistance;
    });
  }

  beginPatrol(px: number, py: number): void {
    if (this.canPlacePatrol(px, py)) {
      this.anchor = { x: px, y: py };
    }
  }

  /** Without an anchor this begins the route instead. Returns true when the obstacle was spawned. */
  completePatrol(px: number, py: number): boolean {
    const anchor = this.anchor;
    if (!anchor) {
      this.beginPatrol(px, py);
      return false;
    }
    if (!this.canPlacePatrol(px, py)) {
      return false;
    }
    this.list.push(createObstacle(anchor.x, anchor.y, { ax: anchor.x, ay: anchor.y, bx: px, by: py }));
    this.anchor = null;
    this.reportCellsUnder(anchor.x, anchor.y, OBSTACLE_SIZE);
    return true;
  }

  cancelPatrol(): void {
    this.anchor = null;
  }

  removeAt(px: number, py: number): void {
    const removed = this.at(px, py);
    if (removed) {
      this.list.splice(this.list.indexOf(removed), 1);
      this.reportCellsUnder(removed.x, removed.y, removed.size);
    }
  }

  clampToView(): void {
    const width = this.layers.viewCols * CELL_SIZE;
    const height = this.layers.viewRows * CELL_SIZE;
    for (const o of this.list) {
      const margin = o.size / 2 + 2;
      o.x = clamp(o.x, margin, width - margin);
      o.y = clamp(o.y, margin, height - margin);
      if (o.patrol) {
        o.patrol.ax = clamp(o.patrol.ax, margin, width - margin);
        o.patrol.ay = clamp(o.patrol.ay, margin, height - margin);
        o.patrol.bx = clamp(o.patrol.bx, margin, width - margin);
        o.patrol.by = clamp(o.patrol.by, margin, height - margin);
      }
    }
  }

  export(): SharedLayout['obstacles'] {
    return this.list.map(({ x, y, patrol }) => ({
      x: x / CELL_SIZE,
      y: y / CELL_SIZE,
      ...(patrol && { patrol: scaleRoute(patrol, 1 / CELL_SIZE) }),
    }));
  }

  /** Replaces all obstacles; those outside the view are left out. */
  import(obstacles: SharedLayout['obstacles']): void {
    const width = this.layers.viewCols * CELL_SIZE;
    const height = this.layers.viewRows * CELL_SIZE;
    const inView = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
    this.clear();
    for (const shared of obstacles) {
      const x = shared.x * CELL_SIZE;
      const y = shared.y * CELL_SIZE;
      const route = shared.patrol ? scaleRoute(shared.patrol, CELL_SIZE) : null;
      if (inView(x, y) && (!route || (inView(route.ax, route.ay) && inView(route.bx, route.by)))) {
        this.list.push(createObstacle(x, y, route));
      }
    }
  }

  move(dt: number): void {
    for (const o of this.list) {
      const prevNe = Math.floor(o.x / CELL_SIZE);
      const prevSe = Math.floor(o.y / CELL_SIZE);
      // A wall painted on top of an obstacle must not trap it: moves out of
      // an already-hit wall are allowed, only fresh entries bounce.
      const stuck = this.layers.hasWallUnderBox(o.x, o.y, OBSTACLE_SIZE);

      if (o.patrol) {
        this.movePatrolling(o, o.patrol, stuck, dt);
      } else {
        this.moveFree(o, stuck, dt);
      }
      this.reportCellsIfMoved(o, prevNe, prevSe);
    }
  }

  private isBlocked(px: number, py: number): boolean {
    return (
      this.layers.hasWallUnderBox(px, py, OBSTACLE_SIZE) ||
      cellsIn(cellsUnderBox(px, py, OBSTACLE_SIZE)).some(this.isTarget)
    );
  }

  /** Slide along both axes, bouncing off blockers on a fresh entry only. */
  private moveFree(o: MovingObstacle, stuck: boolean, dt: number): void {
    const stepX = Math.cos(o.angle) * o.speed * dt;
    const stepY = Math.sin(o.angle) * o.speed * dt;
    if (!this.trySlide(o, stepX, 0, stuck)) {
      o.angle = Math.PI - o.angle;
    }
    if (!this.trySlide(o, 0, stepY, stuck)) {
      o.angle = -o.angle;
    }
    this.bounceOffView(o);
  }

  private trySlide(o: MovingObstacle, stepX: number, stepY: number, stuck: boolean): boolean {
    o.x += stepX;
    o.y += stepY;
    if (stuck || !this.isBlocked(o.x, o.y)) {
      return true;
    }
    o.x -= stepX;
    o.y -= stepY;
    return false;
  }

  private bounceOffView(o: MovingObstacle): void {
    const margin = OBSTACLE_SIZE / 2 + 2;
    const x = clamp(o.x, margin, this.layers.viewCols * CELL_SIZE - margin);
    const y = clamp(o.y, margin, this.layers.viewRows * CELL_SIZE - margin);
    if (x !== o.x) {
      o.angle = Math.PI - o.angle;
      o.x = x;
    }
    if (y !== o.y) {
      o.angle = -o.angle;
      o.y = y;
    }
  }

  /**
   * Move a patrolling obstacle along its route, at most to the endpoint it
   * is heading for — the remainder of a frame's step carries into the swing
   * back, so the speed stays constant through the turn. Walls block like
   * they do for free-floating obstacles: the slide stops at the blocker and
   * continues (or turns) once it is past.
   */
  private movePatrolling(o: MovingObstacle, route: PatrolRoute, stuck: boolean, dt: number): void {
    let remaining = o.speed * dt;
    while (remaining > 0) {
      const toX = o.headingToB ? route.bx : route.ax;
      const toY = o.headingToB ? route.by : route.ay;
      const dx = toX - o.x;
      const dy = toY - o.y;
      const distance = Math.hypot(dx, dy);
      if (distance > remaining) {
        if (this.trySlide(o, (dx / distance) * remaining, 0, stuck)) {
          this.trySlide(o, 0, (dy / distance) * remaining, stuck);
        }
        return;
      }
      o.x = toX;
      o.y = toY;
      o.headingToB = !o.headingToB;
      remaining -= distance;
      if (distance < 0.001) {
        return;
      }
    }
  }

  private reportCellsIfMoved(o: MovingObstacle, prevNe: number, prevSe: number): void {
    const nextNe = Math.floor(o.x / CELL_SIZE);
    const nextSe = Math.floor(o.y / CELL_SIZE);
    if (nextNe === prevNe && nextSe === prevSe) {
      return;
    }
    const reach = Math.ceil(o.size / 2 / CELL_SIZE);
    this.onCellsChanged(
      intersect(this.layers.allCells, {
        minNe: Math.min(prevNe, nextNe) - reach,
        maxNe: Math.max(prevNe, nextNe) + reach,
        minSe: Math.min(prevSe, nextSe) - reach,
        maxSe: Math.max(prevSe, nextSe) + reach,
      }),
    );
  }

  private reportCellsUnder(px: number, py: number, size: number): void {
    const range = intersect(cellsUnderBox(px, py, size), this.layers.allCells);
    if (range.maxNe >= range.minNe && range.maxSe >= range.minSe) {
      this.onCellsChanged(range);
    }
  }
}

function createObstacle(x: number, y: number, patrol: PatrolRoute | null): MovingObstacle {
  const angle = patrol ? 0 : Math.random() * Math.PI * 2;
  return { x, y, angle, speed: OBSTACLE_SPEED, size: OBSTACLE_SIZE, patrol, headingToB: true };
}

function scaleRoute({ ax, ay, bx, by }: Readonly<PatrolRoute>, factor: number): PatrolRoute {
  return { ax: ax * factor, ay: ay * factor, bx: bx * factor, by: by * factor };
}

function coversPoint(o: MovingObstacle, px: number, py: number): boolean {
  const half = o.size / 2;
  return px >= o.x - half && px <= o.x + half && py >= o.y - half && py <= o.y + half;
}
