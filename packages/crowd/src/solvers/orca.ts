import type { CrowdContext, NavigationView, NeighborList } from '../context.js';
import { nonNegative, positive } from '../options.js';
import type { Vec2 } from '../vec2.js';
import type { VelocitySolver } from './types.js';

export interface OrcaSolverOptions {
  /** Collisions with other agents are avoided for this long (seconds); larger values react earlier and more cautiously. Default 2. */
  readonly timeHorizon?: number;
  /** Collisions with blocked cells are avoided for this long (seconds); walls nearer than `radius + obstacleTimeHorizon · maxSpeed` constrain the velocity; 0 turns the obstacle lines off. Default 0. */
  readonly obstacleTimeHorizon?: number;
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
    const vx = agents.vx(i);
    const vy = agents.vy(i);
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
      const j = neighbors.index[n]!;
      const relX = agents.x(j) - x;
      const relY = agents.y(j) - y;
      const relVx = vx - agents.vx(j);
      const relVy = vy - agents.vy(j);
      const distSq = relX * relX + relY * relY;
      const combinedRadius = radius + agents.radius(j);
      const combinedRadiusSq = combinedRadius * combinedRadius;
      let directionX: number;
      let directionY: number;
      let uX: number;
      let uY: number;
      if (distSq > combinedRadiusSq) {
        const wX = relVx - invTimeHorizon * relX;
        const wY = relVy - invTimeHorizon * relY;
        const wLengthSq = wX * wX + wY * wY;
        const dotProduct = wX * relX + wY * relY;
        if (dotProduct < 0 && dotProduct * dotProduct > combinedRadiusSq * wLengthSq) {
          const wLength = Math.sqrt(wLengthSq);
          const unitX = wX / wLength;
          const unitY = wY / wLength;
          directionX = unitY;
          directionY = -unitX;
          uX = (combinedRadius * invTimeHorizon - wLength) * unitX;
          uY = (combinedRadius * invTimeHorizon - wLength) * unitY;
        } else {
          const leg = Math.sqrt(distSq - combinedRadiusSq);
          if (relX * wY - relY * wX > 0) {
            directionX = (relX * leg - relY * combinedRadius) / distSq;
            directionY = (relX * combinedRadius + relY * leg) / distSq;
          } else {
            directionX = -(relX * leg + relY * combinedRadius) / distSq;
            directionY = -(-relX * combinedRadius + relY * leg) / distSq;
          }
          const along = relVx * directionX + relVy * directionY;
          uX = along * directionX - relVx;
          uY = along * directionY - relVy;
        }
      } else {
        const wX = relVx - invTimeStep * relX;
        const wY = relVy - invTimeStep * relY;
        const wLength = Math.sqrt(wX * wX + wY * wY);
        if (wLength < RVO_EPSILON) {
          continue;
        }
        const unitX = wX / wLength;
        const unitY = wY / wLength;
        directionX = unitY;
        directionY = -unitX;
        uX = (combinedRadius * invTimeStep - wLength) * unitX;
        uY = (combinedRadius * invTimeStep - wLength) * unitY;
      }
      lines.push(vx + 0.5 * uX, vy + 0.5 * uY, directionX, directionY);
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
      const cornerInsideWall =
        awayX !== 0 &&
        awayY !== 0 &&
        (nav.isBlocked(ne + Math.sign(awayX), se) || nav.isBlocked(ne, se + Math.sign(awayY)));
      if (distSq === 0 || distSq > rangeSq || cornerInsideWall) {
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
  let tLeft = -dotProduct - sqrtDiscriminant;
  let tRight = -dotProduct + sqrtDiscriminant;
  for (let k = 0; k < lineNo; k++) {
    const otherDirectionX = lines.directionX[k]!;
    const otherDirectionY = lines.directionY[k]!;
    const denominator = directionX * otherDirectionY - directionY * otherDirectionX;
    const numerator = otherDirectionX * (pointY - lines.pointY[k]!) - otherDirectionY * (pointX - lines.pointX[k]!);
    if (Math.abs(denominator) <= RVO_EPSILON) {
      if (numerator < 0) {
        return false;
      }
      continue;
    }
    const t = numerator / denominator;
    if (denominator >= 0) {
      tRight = Math.min(tRight, t);
    } else {
      tLeft = Math.max(tLeft, t);
    }
    if (tLeft > tRight) {
      return false;
    }
  }
  let t: number;
  if (directionOpt) {
    t = optX * directionX + optY * directionY > 0 ? tRight : tLeft;
  } else {
    t = directionX * (optX - pointX) + directionY * (optY - pointY);
    t = Math.max(tLeft, Math.min(t, tRight));
  }
  result.x = pointX + t * directionX;
  result.y = pointY + t * directionY;
  return true;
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
    const directionX = lines.directionX[k]!;
    const directionY = lines.directionY[k]!;
    const pointX = lines.pointX[k]!;
    const pointY = lines.pointY[k]!;
    projected.clear();
    for (let j = 0; j < obstacleCount; j++) {
      projected.push(lines.pointX[j]!, lines.pointY[j]!, lines.directionX[j]!, lines.directionY[j]!);
    }
    for (let j = obstacleCount; j < k; j++) {
      const otherDirectionX = lines.directionX[j]!;
      const otherDirectionY = lines.directionY[j]!;
      const otherPointX = lines.pointX[j]!;
      const otherPointY = lines.pointY[j]!;
      const determinant = directionX * otherDirectionY - directionY * otherDirectionX;
      let projectedPointX: number;
      let projectedPointY: number;
      if (Math.abs(determinant) <= RVO_EPSILON) {
        if (directionX * otherDirectionX + directionY * otherDirectionY > 0) {
          continue;
        }
        projectedPointX = 0.5 * (pointX + otherPointX);
        projectedPointY = 0.5 * (pointY + otherPointY);
      } else {
        const along =
          (otherDirectionX * (pointY - otherPointY) - otherDirectionY * (pointX - otherPointX)) / determinant;
        projectedPointX = pointX + along * directionX;
        projectedPointY = pointY + along * directionY;
      }
      const bisectorX = otherDirectionX - directionX;
      const bisectorY = otherDirectionY - directionY;
      const bisectorLength = Math.sqrt(bisectorX * bisectorX + bisectorY * bisectorY);
      projected.push(projectedPointX, projectedPointY, bisectorX / bisectorLength, bisectorY / bisectorLength);
    }
    const previousX = result.x;
    const previousY = result.y;
    if (linearProgram2(projected, radius, -directionY, directionX, true, result) < projected.count) {
      result.x = previousX;
      result.y = previousY;
    }
    distance = violates(lines, k, result.x, result.y);
  }
}

function violates(lines: OrcaLines, k: number, x: number, y: number): number {
  return lines.directionX[k]! * (lines.pointY[k]! - y) - lines.directionY[k]! * (lines.pointX[k]! - x);
}

function grown(values: Float64Array, capacity: number): Float64Array<ArrayBuffer> {
  const next = new Float64Array(capacity);
  next.set(values);
  return next;
}
