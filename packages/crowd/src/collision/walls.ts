import type { NavigationView } from '../context.js';
import type { Vec2 } from '../vec2.js';

const PASSES = 3;
const PUSH_OUT_LIMIT = 4096;
const PUSH_OUT_INSET = 1e-3;
const SWEEP_TOLERANCE = 1e-6;

/**
 * Move a circle by (dx, dy) against the blocked cells, in sub-steps of at
 * most `min(radius / 2, 0.25)` cells so it cannot tunnel through a wall one
 * cell thick: after each sub-step the body is pushed back out, so its
 * center never gets further into a wall than half a sub-step. Should a
 * center still end up inside a wall cell, the sub-step is undone (per axis,
 * so the circle still slides). Sliding: at each contact the velocity loses
 * its component into the wall (pass `vel` = null to leave velocities alone).
 */
export function moveWithWalls(
  nav: NavigationView,
  pos: Vec2,
  vel: Vec2 | null,
  radius: number,
  dx: number,
  dy: number,
): void {
  const maxStep = Math.max(0.02, Math.min(radius / 2, 0.25));
  const steps = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) / maxStep));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let s = 0; s < steps; s++) {
    const x = pos.x;
    const y = pos.y;
    pos.x += sx;
    pos.y += sy;
    if (nav.isBlocked(Math.floor(pos.x), Math.floor(pos.y)) && !nav.isBlocked(Math.floor(x), Math.floor(y))) {
      pos.y = y;
      if (nav.isBlocked(Math.floor(pos.x), Math.floor(pos.y))) {
        pos.x = x;
        pos.y = y + sy;
        if (nav.isBlocked(Math.floor(pos.x), Math.floor(pos.y))) {
          pos.y = y;
        }
      }
    }
    resolveWalls(nav, pos, vel, radius);
  }
}

/**
 * Push a circle out of every blocked cell it overlaps: against the cell's
 * AABB, so edges and corners are both handled. A center inside a blocked
 * cell (or outside the map) is first moved into the nearest free cell.
 * Returns true when it touched a wall.
 */
export function resolveWalls(nav: NavigationView, pos: Vec2, vel: Vec2 | null, radius: number): boolean {
  let touched = false;
  if (nav.isBlocked(Math.floor(pos.x), Math.floor(pos.y))) {
    pushOut(nav, pos);
    touched = true;
  }
  const r2 = radius * radius;
  for (let pass = 0; pass < PASSES; pass++) {
    let hit = false;
    const ne0 = Math.floor(pos.x - radius);
    const ne1 = Math.floor(pos.x + radius);
    const se0 = Math.floor(pos.y - radius);
    const se1 = Math.floor(pos.y + radius);
    for (let se = se0; se <= se1; se++) {
      for (let ne = ne0; ne <= ne1; ne++) {
        if (!nav.isBlocked(ne, se)) {
          continue;
        }
        const cx = pos.x < ne ? ne : Math.min(pos.x, ne + 1);
        const cy = pos.y < se ? se : Math.min(pos.y, se + 1);
        const ox = pos.x - cx;
        const oy = pos.y - cy;
        const d2 = ox * ox + oy * oy;
        if (d2 >= r2) {
          continue;
        }
        let nx: number;
        let ny: number;
        let d: number;
        if (d2 > 0) {
          d = Math.sqrt(d2);
          nx = ox / d;
          ny = oy / d;
        } else {
          nx = pos.x >= ne + 1 ? 1 : pos.x <= ne ? -1 : 0;
          ny = pos.y >= se + 1 ? 1 : pos.y <= se ? -1 : 0;
          const len = Math.sqrt(nx * nx + ny * ny);
          if (len === 0) {
            pushOut(nav, pos);
            hit = true;
            continue;
          }
          nx /= len;
          ny /= len;
          d = 0;
        }
        pos.x += nx * (radius - d);
        pos.y += ny * (radius - d);
        if (vel) {
          const vn = vel.x * nx + vel.y * ny;
          if (vn < 0) {
            vel.x -= vn * nx;
            vel.y -= vn * ny;
          }
        }
        hit = true;
      }
    }
    if (!hit) {
      break;
    }
    touched = true;
  }
  return touched;
}

/**
 * Move a point inside a blocked cell (or outside the map) to the nearest
 * point of a free cell, just inside its border: the free cells of the first
 * breadth-first ring that has any, and of the ring after it (a diagonal
 * cell can be nearer), are compared by their distance from the point. So
 * a body pressed into a wall comes out on the side it came from, not on
 * whichever side the search order reaches first. Ties go to the cell found
 * first, in a fixed neighbor order. Returns false (and leaves the point)
 * when no free cell is near.
 */
export function pushOut(nav: NavigationView, pos: Vec2): boolean {
  const startNe = clamp(Math.floor(pos.x), 0, nav.width - 1);
  const startSe = clamp(Math.floor(pos.y), 0, nav.height - 1);
  const seen = new Set<number>([startNe + startSe * nav.width]);
  const queue: number[] = [startNe, startSe, 0];
  let bestNe = 0;
  let bestSe = 0;
  let bestD2 = Infinity;
  let lastDepth = Infinity;
  for (let head = 0; head < queue.length && seen.size <= PUSH_OUT_LIMIT; head += 3) {
    const ne = queue[head]!;
    const se = queue[head + 1]!;
    const depth = queue[head + 2]!;
    if (depth > lastDepth) {
      break;
    }
    if (!nav.isBlocked(ne, se)) {
      const dx = pos.x - clamp(pos.x, ne, ne + 1);
      const dy = pos.y - clamp(pos.y, se, se + 1);
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestNe = ne;
        bestSe = se;
      }
      if (lastDepth === Infinity) {
        lastDepth = depth + 1;
      }
      continue;
    }
    for (const [dNe, dSe] of NEIGHBORS) {
      const n = ne + dNe;
      const s = se + dSe;
      if (n < 0 || s < 0 || n >= nav.width || s >= nav.height) {
        continue;
      }
      const key = n + s * nav.width;
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(n, s, depth + 1);
      }
    }
  }
  if (bestD2 === Infinity) {
    return false;
  }
  pos.x = clamp(pos.x, bestNe + PUSH_OUT_INSET, bestNe + 1 - PUSH_OUT_INSET);
  pos.y = clamp(pos.y, bestSe + PUSH_OUT_INSET, bestSe + 1 - PUSH_OUT_INSET);
  return true;
}

/**
 * True when a circle of `radius` moving straight from (fromX, fromY) to
 * (toX, toY) passes every blocked cell at a distance of at least `radius`.
 * Only cells the circle approaches and then leaves behind count: a cell it
 * still approaches at the destination stops the body there instead of
 * catching it on the way, and a cell it already moves away from at the start
 * no longer holds it back.
 */
export function isSweepClear(
  nav: NavigationView,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  radius: number,
): boolean {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const reach = Math.max(0, radius - SWEEP_TOLERANCE);
  const se0 = Math.floor(Math.min(fromY, toY) - radius);
  const se1 = Math.floor(Math.max(fromY, toY) + radius);
  for (let se = se0; se <= se1; se++) {
    let enter = 0;
    let exit = 1;
    if (dy !== 0) {
      const a = (se - radius - fromY) / dy;
      const b = (se + 1 + radius - fromY) / dy;
      enter = Math.max(0, Math.min(a, b));
      exit = Math.min(1, Math.max(a, b));
    }
    if (enter > exit) {
      continue;
    }
    const enterX = fromX + enter * dx;
    const exitX = fromX + exit * dx;
    const ne0 = Math.floor(Math.min(enterX, exitX) - radius);
    const ne1 = Math.floor(Math.max(enterX, exitX) + radius);
    for (let ne = ne0; ne <= ne1; ne++) {
      if (nav.isBlocked(ne, se) && passesCellWithin(fromX, fromY, dx, dy, ne, se, reach)) {
        return false;
      }
    }
  }
  return true;
}

function passesCellWithin(
  x: number,
  y: number,
  dx: number,
  dy: number,
  ne: number,
  se: number,
  reach: number,
): boolean {
  const startClosesIn = dx * (x - clamp(x, ne, ne + 1)) + dy * (y - clamp(y, se, se + 1)) < 0;
  const toX = x + dx;
  const toY = y + dy;
  const endMovesAway = dx * (toX - clamp(toX, ne, ne + 1)) + dy * (toY - clamp(toY, se, se + 1)) > 0;
  if (!startClosesIn || !endMovesAway) {
    return false;
  }
  if (crossesCell(x, y, dx, dy, ne, se)) {
    return true;
  }
  const reachSq = reach * reach;
  return (
    cornerDistanceSq(ne, se, x, y, dx, dy) < reachSq ||
    cornerDistanceSq(ne + 1, se, x, y, dx, dy) < reachSq ||
    cornerDistanceSq(ne, se + 1, x, y, dx, dy) < reachSq ||
    cornerDistanceSq(ne + 1, se + 1, x, y, dx, dy) < reachSq
  );
}

function crossesCell(x: number, y: number, dx: number, dy: number, ne: number, se: number): boolean {
  const enter = Math.max(0, slabEnter(x, dx, ne), slabEnter(y, dy, se));
  const exit = Math.min(1, slabExit(x, dx, ne), slabExit(y, dy, se));
  return enter <= exit;
}

function slabEnter(from: number, delta: number, lo: number): number {
  if (delta === 0) {
    return from >= lo && from <= lo + 1 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  }
  return Math.min((lo - from) / delta, (lo + 1 - from) / delta);
}

function slabExit(from: number, delta: number, lo: number): number {
  if (delta === 0) {
    return from >= lo && from <= lo + 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  }
  return Math.max((lo - from) / delta, (lo + 1 - from) / delta);
}

function cornerDistanceSq(cornerX: number, cornerY: number, x: number, y: number, dx: number, dy: number): number {
  const t = clamp(((cornerX - x) * dx + (cornerY - y) * dy) / (dx * dx + dy * dy), 0, 1);
  const ox = x + t * dx - cornerX;
  const oy = y + t * dy - cornerY;
  return ox * ox + oy * oy;
}

const NEIGHBORS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : Math.min(v, hi);
}
