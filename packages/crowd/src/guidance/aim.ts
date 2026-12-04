import type { Vec2 } from '../vec2.js';

/** True when the target is not the goal cell center, i.e. an assigner or `setGoal()` chose it. */
export function isOwnTarget(targetX: number, targetY: number, goalNe: number, goalSe: number): boolean {
  return targetX !== goalNe + 0.5 || targetY !== goalSe + 0.5;
}

export function withinDistance(x: number, y: number, toX: number, toY: number, distance: number): boolean {
  const dx = toX - x;
  const dy = toY - y;
  return dx * dx + dy * dy <= distance * distance;
}

/** Velocity from (x, y) towards (aimX, aimY), slowing down linearly within `slowRadius` of the target. */
export function aimAt(
  x: number,
  y: number,
  aimX: number,
  aimY: number,
  targetX: number,
  targetY: number,
  maxSpeed: number,
  slowRadius: number,
  out: Vec2,
): void {
  const dx = aimX - x;
  const dy = aimY - y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-9) {
    return;
  }
  const gx = targetX - x;
  const gy = targetY - y;
  const toTarget = Math.sqrt(gx * gx + gy * gy);
  const speed = slowRadius > 0 ? maxSpeed * Math.min(1, toTarget / slowRadius) : maxSpeed;
  out.x = (dx / len) * speed;
  out.y = (dy / len) * speed;
}
