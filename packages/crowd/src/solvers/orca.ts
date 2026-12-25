import type { AgentView, CrowdContext, NavigationView, NeighborList } from '../context.js';
import { nonNegative, positive } from '../options.js';
import type { Vec2 } from '../vec2.js';
import type { VelocitySolver } from './types.js';

export interface OrcaSolverOptions {
  /** Collisions with other agents are avoided for this long (seconds); larger values react earlier and more cautiously. Default 2. */
  readonly timeHorizon?: number;
  readonly obstacleTimeHorizon?: number;
}

interface LineRange {
  left: number;
  right: number;
}

const RVO_EPSILON = 0.00001;
const SYMMETRY_BREAKING_TURN = 0.01;

export class OrcaLines {
  count = 0;
  pointX = new Float64Array(16);
  pointY = new Float64Array(16);
  directionX = new Float64Array(16);
  directionY = new Float64Array(16);

  clear(): void {
    this.count = 0;
  }

  push(pointX: number, pointY: number, directionX: number, directionY: number): void {
    if (this.count === this.pointX.length) {
      const capacity = this.count * 2;
      this.pointX = grown(this.pointX, capacity);
      this.pointY = grown(this.pointY, capacity);
      this.directionX = grown(this.directionX, capacity);
      this.directionY = grown(this.directionY, capacity);
    }
    const k = this.count++;
    this.pointX[k] = pointX;
    this.pointY[k] = pointY;
    this.directionX[k] = directionX;
    this.directionY[k] = directionY;
  }
}

/**
 * Optimal Reciprocal Collision Avoidance (van den Berg, Guy, Lin and
 * Manocha, Robotics Research, 2011), ported from RVO2.
 *
 * Every neighbor contributes a half-plane of velocities that stay
 * collision-free for `timeHorizon`, each agent taking half the
 * responsibility. With an `obstacleTimeHorizon` above 0, every blocked cell
 * within reach contributes a half-plane that limits the speed towards its
 * nearest point, so the agent reaches it no sooner than after
 * `obstacleTimeHorizon`; the agent takes the full responsibility, and these
 * half-planes always hold. They keep agents off corners but jam crowds in
 * narrow passages, so they are off by default. A linear program picks
 * the velocity closest to the preferred one within the top speed; when the
 * half-planes leave no room, a second program picks the velocity that
 * violates the neighbors' half-planes least.
 *
 * With neighbors, the preferred velocity turns slightly to the agent's right, so two
 * agents meeting exactly head-on pass each other instead of braking in
 * front of each other forever. The constraints follow the neighbor list,
 * ordered by (distance, id), so the incremental program is deterministic. Ignores `maxAccel`, so the
 * velocities stay collision-free in the sense of ORCA, and ignores
 * steering forces. Needs only `sqrt` and arithmetic, so it keeps lockstep.
 * Agents beyond the neighbor radius are not seen: keep
 * `neighborRadius ≥ timeHorizon · 2 · maxSpeed + 2 · radius`.
 */
export class OrcaSolver implements VelocitySolver {
  readonly kind: string = 'OrcaSolver';
  private timeHorizon = 2;
  private obstacleTimeHorizon = 0;
  private readonly lines = new OrcaLines();
  private readonly projected = new OrcaLines();

  constructor(options: OrcaSolverOptions = {}) {
    this.configure(options);
  }

  /** Change options while the simulation runs; omitted ones keep their value. */
  configure(options: OrcaSolverOptions): void {
    const timeHorizon = positive('timeHorizon', options.timeHorizon ?? this.timeHorizon);
    this.obstacleTimeHorizon = nonNegative(
      'obstacleTimeHorizon',
      options.obstacleTimeHorizon ?? this.obstacleTimeHorizon,
    );
    this.timeHorizon = timeHorizon;
  }

  /** Current options. */
  get options(): Required<OrcaSolverOptions> {
    return { timeHorizon: this.timeHorizon, obstacleTimeHorizon: this.obstacleTimeHorizon };
  }

  solve(ctx: CrowdContext, i: number, neighbors: NeighborList, preferred: Readonly<Vec2>, out: Vec2): void {
    const agents = ctx.agents;
    const x = agents.x(i);
    const y = agents.y(i);
    const radius = agents.radius(i);
    const maxSpeed = agents.maxSpeed(i);
    const invTimeHorizon = 1 / this.timeHorizon;
    const invTimeStep = 1 / ctx.dt;
    const lines = this.lines;
    lines.clear();
    if (this.obstacleTimeHorizon > 0) {
      pushObstacleLines(ctx.navigation, x, y, radius, maxSpeed, this.obstacleTimeHorizon, lines);
    }
    const obstacleCount = lines.count;
    for (let n = 0; n < neighbors.count; n++) {
      pushNeighborLine(agents, i, neighbors.index[n]!, invTimeHorizon, invTimeStep, lines);
    }
    const turn = lines.count > obstacleCount ? SYMMETRY_BREAKING_TURN : 0;
    const optX = preferred.x - turn * preferred.y;
    const optY = preferred.y + turn * preferred.x;
    const failedLine = linearProgram2(lines, maxSpeed, optX, optY, false, out);
    if (failedLine < lines.count) {
      linearProgram3(lines, obstacleCount, failedLine, maxSpeed, out, this.projected);
    }
  }
}

function pushNeighborLine(
  agents: AgentView,
  i: number,
  j: number,
  invTimeHorizon: number,
  invTimeStep: number,
  lines: OrcaLines,
): void {
  const vx = agents.vx(i);
  const vy = agents.vy(i);
  const relX = agents.x(j) - agents.x(i);
  const relY = agents.y(j) - agents.y(i);
  const relVx = vx - agents.vx(j);
  const relVy = vy - agents.vy(j);
  const distSq = relX * relX + relY * relY;
  const combinedRadius = agents.radius(i) + agents.radius(j);
  const combinedRadiusSq = combinedRadius * combinedRadius;
  const overlapping = distSq <= combinedRadiusSq;
  const invTime = overlapping ? invTimeStep : invTimeHorizon;
  const wX = relVx - invTime * relX;
  const wY = relVy - invTime * relY;
  const wLengthSq = wX * wX + wY * wY;
  const dotProduct = wX * relX + wY * relY;
  if (overlapping || (dotProduct < 0 && dotProduct * dotProduct > combinedRadiusSq * wLengthSq)) {
    const wLength = Math.sqrt(wLengthSq);
    if (overlapping && wLength < RVO_EPSILON) {
      return;
    }
    const unitX = wX / wLength;
    const unitY = wY / wLength;
    const u = combinedRadius * invTime - wLength;
    lines.push(vx + 0.5 * (u * unitX), vy + 0.5 * (u * unitY), unitY, -unitX);
    return;
  }
  const leg = Math.sqrt(distSq - combinedRadiusSq);
  const side = relX * wY - relY * wX > 0 ? 1 : -1;
  const directionX = (side * (relX * leg - side * relY * combinedRadius)) / distSq;
  const directionY = (side * (side * relX * combinedRadius + relY * leg)) / distSq;
  const along = relVx * directionX + relVy * directionY;
  lines.push(vx + 0.5 * (along * directionX - relVx), vy + 0.5 * (along * directionY - relVy), directionX, directionY);
}

function pushObstacleLines(
  nav: NavigationView,
  x: number,
  y: number,
  radius: number,
  maxSpeed: number,
  obstacleTimeHorizon: number,
  lines: OrcaLines,
): void {
  const range = radius + obstacleTimeHorizon * maxSpeed;
  const rangeSq = range * range;
  const se1 = Math.floor(y + range);
  const ne1 = Math.floor(x + range);
  for (let se = Math.floor(y - range); se <= se1; se++) {
    for (let ne = Math.floor(x - range); ne <= ne1; ne++) {
      if (!nav.isBlocked(ne, se)) {
        continue;
      }
      const awayX = x - Math.max(ne, Math.min(x, ne + 1));
      const awayY = y - Math.max(se, Math.min(y, se + 1));
      const distSq = awayX * awayX + awayY * awayY;
      if (distSq === 0 || distSq > rangeSq || isCornerInsideWall(nav, ne, se, awayX, awayY)) {
        continue;
      }
      const dist = Math.sqrt(distSq);
      const normalX = awayX / dist;
      const normalY = awayY / dist;
      const approachSpeed = Math.max(0, dist - radius) / obstacleTimeHorizon;
      lines.push(-normalX * approachSpeed, -normalY * approachSpeed, normalY, -normalX);
    }
  }
}

function isCornerInsideWall(nav: NavigationView, ne: number, se: number, awayX: number, awayY: number): boolean {
  return (
    awayX !== 0 && awayY !== 0 && (nav.isBlocked(ne + Math.sign(awayX), se) || nav.isBlocked(ne, se + Math.sign(awayY)))
  );
}

export function linearProgram1(
  lines: OrcaLines,
  lineNo: number,
  radius: number,
  optX: number,
  optY: number,
  directionOpt: boolean,
  result: Vec2,
): boolean {
  const pointX = lines.pointX[lineNo]!;
  const pointY = lines.pointY[lineNo]!;
  const directionX = lines.directionX[lineNo]!;
  const directionY = lines.directionY[lineNo]!;
  const dotProduct = pointX * directionX + pointY * directionY;
  const discriminant = dotProduct * dotProduct + radius * radius - (pointX * pointX + pointY * pointY);
  if (discriminant < 0) {
    return false;
  }
  const sqrtDiscriminant = Math.sqrt(discriminant);
  const range: LineRange = { left: -dotProduct - sqrtDiscriminant, right: -dotProduct + sqrtDiscriminant };
  for (let k = 0; k < lineNo; k++) {
    const otherDirectionX = lines.directionX[k]!;
    const otherDirectionY = lines.directionY[k]!;
    const denominator = directionX * otherDirectionY - directionY * otherDirectionX;
    const numerator = otherDirectionX * (pointY - lines.pointY[k]!) - otherDirectionY * (pointX - lines.pointX[k]!);
    clipRange(range, numerator, denominator);
    if (range.left > range.right) {
      return false;
    }
  }
  let t: number;
  if (directionOpt) {
    t = optX * directionX + optY * directionY > 0 ? range.right : range.left;
  } else {
    t = directionX * (optX - pointX) + directionY * (optY - pointY);
    t = Math.max(range.left, Math.min(t, range.right));
  }
  result.x = pointX + t * directionX;
  result.y = pointY + t * directionY;
  return true;
}

function clipRange(range: LineRange, numerator: number, denominator: number): void {
  if (Math.abs(denominator) > RVO_EPSILON) {
    const t = numerator / denominator;
    if (denominator >= 0) {
      range.right = Math.min(range.right, t);
    } else {
      range.left = Math.max(range.left, t);
    }
  } else if (numerator < 0) {
    range.right = Number.NEGATIVE_INFINITY;
  }
}

export function linearProgram2(
  lines: OrcaLines,
  radius: number,
  optX: number,
  optY: number,
  directionOpt: boolean,
  result: Vec2,
): number {
  const optLengthSq = optX * optX + optY * optY;
  if (directionOpt) {
    result.x = optX * radius;
    result.y = optY * radius;
  } else if (optLengthSq > radius * radius) {
    const optLength = Math.sqrt(optLengthSq);
    result.x = (optX / optLength) * radius;
    result.y = (optY / optLength) * radius;
  } else {
    result.x = optX;
    result.y = optY;
  }
  for (let k = 0; k < lines.count; k++) {
    if (violates(lines, k, result.x, result.y) > 0) {
      const previousX = result.x;
      const previousY = result.y;
      if (!linearProgram1(lines, k, radius, optX, optY, directionOpt, result)) {
        result.x = previousX;
        result.y = previousY;
        return k;
      }
    }
  }
  return lines.count;
}

export function linearProgram3(
  lines: OrcaLines,
  obstacleCount: number,
  beginLine: number,
  radius: number,
  result: Vec2,
  projected: OrcaLines,
): void {
  let distance = 0;
  for (let k = beginLine; k < lines.count; k++) {
    if (violates(lines, k, result.x, result.y) <= distance) {
      continue;
    }
    projectLines(lines, obstacleCount, k, projected);
    const previousX = result.x;
    const previousY = result.y;
    if (
      linearProgram2(projected, radius, -lines.directionY[k]!, lines.directionX[k]!, true, result) < projected.count
    ) {
      result.x = previousX;
      result.y = previousY;
    }
    distance = violates(lines, k, result.x, result.y);
  }
}

function projectLines(lines: OrcaLines, obstacleCount: number, k: number, projected: OrcaLines): void {
  projected.clear();
  for (let j = 0; j < obstacleCount; j++) {
    projected.push(lines.pointX[j]!, lines.pointY[j]!, lines.directionX[j]!, lines.directionY[j]!);
  }
  for (let j = obstacleCount; j < k; j++) {
    pushEquidistantLine(lines, k, j, projected);
  }
}

function pushEquidistantLine(lines: OrcaLines, k: number, j: number, projected: OrcaLines): void {
  const directionX = lines.directionX[k]!;
  const directionY = lines.directionY[k]!;
  const pointX = lines.pointX[k]!;
  const pointY = lines.pointY[k]!;
  const otherDirectionX = lines.directionX[j]!;
  const otherDirectionY = lines.directionY[j]!;
  const otherPointX = lines.pointX[j]!;
  const otherPointY = lines.pointY[j]!;
  const determinant = directionX * otherDirectionY - directionY * otherDirectionX;
  const parallel = Math.abs(determinant) <= RVO_EPSILON;
  if (parallel && directionX * otherDirectionX + directionY * otherDirectionY > 0) {
    return;
  }
  const along = (otherDirectionX * (pointY - otherPointY) - otherDirectionY * (pointX - otherPointX)) / determinant;
  const bisectorX = otherDirectionX - directionX;
  const bisectorY = otherDirectionY - directionY;
  const bisectorLength = Math.sqrt(bisectorX * bisectorX + bisectorY * bisectorY);
  projected.push(
    parallel ? 0.5 * (pointX + otherPointX) : pointX + along * directionX,
    parallel ? 0.5 * (pointY + otherPointY) : pointY + along * directionY,
    bisectorX / bisectorLength,
    bisectorY / bisectorLength,
  );
}

function violates(lines: OrcaLines, k: number, x: number, y: number): number {
  return lines.directionX[k]! * (lines.pointY[k]! - y) - lines.directionY[k]! * (lines.pointX[k]! - x);
}

function grown(values: Float64Array, capacity: number): Float64Array<ArrayBuffer> {
  const next = new Float64Array(capacity);
  next.set(values);
  return next;
}
