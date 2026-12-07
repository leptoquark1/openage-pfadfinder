import { FlowDir } from '@leptoquark1/openage-pfadfinder';
import { COLORS } from '../theme.js';
import { CrowdScene } from '../world/scene.js';
import type { Mob, World } from '../world/world.js';

export const FLOW_VECTORS: Record<number, readonly [number, number]> = {
  [FlowDir.NORTH]: [0, -1],
  [FlowDir.NORTH_EAST]: [0.7, -0.7],
  [FlowDir.EAST]: [1, 0],
  [FlowDir.SOUTH_EAST]: [0.7, 0.7],
  [FlowDir.SOUTH]: [0, 1],
  [FlowDir.SOUTH_WEST]: [-0.7, 0.7],
  [FlowDir.WEST]: [-1, 0],
  [FlowDir.NORTH_WEST]: [-0.7, -0.7],
};

export function mobColor(world: World, mob: Mob): string {
  return world instanceof CrowdScene ? world.colorOf(mob.group) : COLORS.mob;
}
