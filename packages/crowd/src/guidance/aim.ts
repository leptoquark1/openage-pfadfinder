import type { AgentView } from '../context.js';
import type { Vec2 } from '../vec2.js';

export function isOwnTarget(targetX: number, targetY: number, goalNe: number, goalSe: number): boolean {
  return targetX !== goalNe + 0.5 || targetY !== goalSe + 0.5;
}

export function withinDistance(x: number, y: number, toX: number, toY: number, distance: number): boolean {
  const dx = toX - x;
  const dy = toY - y;
  return dx * dx + dy * dy <= distance * distance;
}

export function aimAt(agents: AgentView, i: number, aimX: number, aimY: number, slowRadius: number, out: Vec2): void {
  const x = agents.x(i);
  const y = agents.y(i);
  const dx = aimX - x;
  const dy = aimY - y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-9) {
    return;
  }
  const gx = agents.targetX(i) - x;
  const gy = agents.targetY(i) - y;
  const toTarget = Math.sqrt(gx * gx + gy * gy);
  const maxSpeed = agents.maxSpeed(i);
  const speed = slowRadius > 0 ? maxSpeed * Math.min(1, toTarget / slowRadius) : maxSpeed;
  out.x = (dx / len) * speed;
  out.y = (dy / len) * speed;
}
