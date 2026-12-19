import { isSweepClear } from '../collision/walls.js';
import type { AgentView, CrowdContext } from '../context.js';
import type { Vec2 } from '../vec2.js';

export function seesOwnTarget({ agents, navigation }: CrowdContext, i: number): boolean {
  const targetX = agents.targetX(i);
  const targetY = agents.targetY(i);
  return (
    (targetX !== agents.goalNe(i) + 0.5 || targetY !== agents.goalSe(i) + 0.5) &&
    isSweepClear(navigation, agents.x(i), agents.y(i), targetX, targetY, agents.radius(i))
  );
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
