import type { SceneKind } from './components/SceneSwitch.js';
import type { Mode } from './theme.js';
import type { CrowdGroup } from './world/scene.js';
import type { WorldStats } from './world/world.js';

export function groupNote(group: CrowdGroup): string {
  if (group.finishedAt !== null) {
    return `${group.finishedAt.toFixed(1)} s`;
  }
  return group.stuck > 0 ? `${group.stuck} stuck` : '';
}

/** Replaces a mode the scene does not offer with its counterpart there. */
export function modeForScene(mode: Mode | null, scene: SceneKind): Mode | null {
  if (scene === 'crowds' && mode === 'mob') {
    return 'start';
  }
  if (scene === 'sandbox' && mode === 'start') {
    return 'target';
  }
  return mode;
}

/** Why scattering walls is unavailable, or null when it works. */
export function scatterHint(scene: SceneKind, { hasTarget }: WorldStats): string | null {
  if (scene === 'crowds') {
    return 'Scatter has no effect in the crowd scene';
  }
  return hasTarget ? null : 'Place a target first: scatter puts walls around it';
}

export function statusText(scene: SceneKind, stats: WorldStats, mode: Mode | null): string {
  if (scene === 'crowds') {
    return '';
  }
  if (!stats.hasTarget && (stats.mobs > 0 || mode === 'mob')) {
    return 'no target set';
  }
  return stats.blocked > 0 ? `${stats.blocked} mob(s) without a path` : '';
}
