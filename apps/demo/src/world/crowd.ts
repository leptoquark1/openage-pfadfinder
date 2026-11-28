import type { Pathfinder } from '@leptoquark1/openage-pfadfinder';
import {
  type CrowdContext,
  CrowdSimulation,
  DensityCostModel,
  FlowRouteGuidance,
  type NeighborList,
  PowerLawAvoidance,
  Separation,
  SideRule,
  type SteeringForce,
  type Vec2,
} from '@leptoquark1/openage-pfadfinder-crowd';

export const CROWD_TIMESTEP = 1 / 60;
export const MAX_CROWD_STEPS = 3;

export interface CrowdSettings {
  readonly lanes: boolean;
  readonly congestion: boolean;
}

export const DEFAULT_CROWD_SETTINGS: CrowdSettings = { lanes: true, congestion: false };

export interface ObstacleView {
  readonly x: number;
  readonly y: number;
  readonly half: number;
}

export class ObstacleRepulsion implements SteeringForce {
  private readonly obstacles: () => readonly ObstacleView[];
  private readonly margin: number;
  private readonly strength: number;

  constructor(obstacles: () => readonly ObstacleView[], margin = 0.25, strength = 40) {
    this.obstacles = obstacles;
    this.margin = margin;
    this.strength = strength;
  }

  accumulate(ctx: CrowdContext, i: number, _neighbors: NeighborList, out: Vec2): void {
    const x = ctx.agents.x(i);
    const y = ctx.agents.y(i);
    const reach = ctx.agents.radius(i) + this.margin;
    for (const o of this.obstacles()) {
      const dx = x - o.x;
      const dy = y - o.y;
      const dist = Math.hypot(dx, dy);
      const range = o.half + reach;
      if (dist < range && dist > 1e-6) {
        const push = (range - dist) / range;
        out.x += (dx / dist) * push * this.strength;
        out.y += (dy / dist) * push * this.strength;
      }
    }
  }
}

export function createCrowd(
  pathfinder: Pathfinder,
  gridId: number,
  settings: CrowdSettings,
  obstacles: () => readonly ObstacleView[],
  arrivalRadius: number,
): { crowd: CrowdSimulation; guidance: FlowRouteGuidance } {
  const guidance = new FlowRouteGuidance(pathfinder, gridId);
  const crowd = new CrowdSimulation(pathfinder, gridId, {
    timestep: CROWD_TIMESTEP,
    guidance,
    preferredModifiers: settings.lanes ? [new SideRule()] : [],
    forces: [new PowerLawAvoidance(), new Separation(), new ObstacleRepulsion(obstacles)],
    congestion: settings.congestion ? new DensityCostModel() : null,
    arrivalRadius,
  });
  return { crowd, guidance };
}
