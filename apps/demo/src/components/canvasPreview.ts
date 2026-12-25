import type { Waypoint } from '@leptoquark1/openage-pfadfinder';
import { type Mode, terrainOfMode } from '../theme.js';
import type { Scene } from '../world/scene.js';
import type { Mob, MovingObstacle, WorldStats } from '../world/world.js';
import { TERRAINS, type TerrainId } from '../world/terrain.js';

const CROSSHAIR_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="25" height="25"><path d="M12.5 2v8M12.5 15v8M2 12.5h8M15 12.5h8" stroke="#fff" stroke-opacity="0.5"/></svg>',
)}") 12 12, crosshair`;

const PLACEMENT_HINTS: Record<Exclude<Mode, TerrainId>, readonly [verb: string, thing: string, erased: string]> = {
  target: ['Set', 'target', ''],
  start: ['Set', 'start', ''],
  mob: ['Place', 'mob', 'mob'],
  obstacle: ['Paint', 'wall', 'wall'],
  movingObstacle: ['Place', 'tramp', 'obstacle'],
  patrolObstacle: ['Set', 'patrol start', 'obstacle'],
};

const CELL_PREVIEW_MODES: readonly Mode[] = ['target', 'start', 'obstacle'];

/**
 * What the mode under the cursor would do there: place its object (valid or
 * not), or right-click-remove the object underneath. Drives both the preview
 * overlay and the cursor style.
 */
export interface Preview {
  readonly mode: Mode;
  readonly x: number;
  readonly y: number;
  /** True when the mode's object can be placed at this position. */
  readonly valid: boolean;
  /** Wall or terrain cell / moving obstacle / mob that right-click would remove here. */
  readonly eraseCandidate: Waypoint | MovingObstacle | Mob | null;
  /** Pending patrol anchor, when the mode is mid-placement. */
  readonly patrolAnchor: { x: number; y: number } | null;
}

export function snapsToCell(preview: Preview): boolean {
  return preview.eraseCandidate
    ? 'ne' in preview.eraseCandidate
    : terrainOfMode(preview.mode) !== null || CELL_PREVIEW_MODES.includes(preview.mode);
}

/** True for the modes that paint cells and keep painting while dragged. */
export function isPaintMode(mode: Mode | null): boolean {
  return mode === 'obstacle' || terrainOfMode(mode) !== null;
}

function terrainHint(mode: Mode, eraseCandidate: Preview['eraseCandidate']): string | null {
  const terrain = TERRAINS.find(t => t.id === mode);
  if (!terrain) {
    return null;
  }
  const name = terrain.label.toLowerCase();
  return eraseCandidate ? `Right-click to erase ${name}` : `Paint ${name}, cost ${terrain.cost}`;
}

function placementHint(preview: Preview, crowds: boolean): string {
  const { mode, eraseCandidate, patrolAnchor } = preview;
  const [verb, placed, erased] = PLACEMENT_HINTS[mode as Exclude<Mode, TerrainId>];
  if (eraseCandidate) {
    return `Remove ${erased}`;
  }
  const thing =
    mode === 'target' && crowds ? 'the goal' : mode === 'patrolObstacle' && patrolAnchor ? 'the patrol end' : placed;
  return `${verb} ${thing}`;
}

export function previewHint(preview: Preview, crowds: boolean): string | null {
  if (!preview.valid && !preview.eraseCandidate) {
    return null;
  }
  return terrainHint(preview.mode, preview.eraseCandidate) ?? placementHint(preview, crowds);
}

/** Pointer over an object right-click removes, not-allowed when placing is impossible. */
export function cursorStyle(preview: Preview | null): string {
  if (preview?.eraseCandidate) {
    return 'pointer';
  }
  return preview && !preview.valid ? 'not-allowed' : CROSSHAIR_CURSOR;
}

export function isSameStats(a: WorldStats, b: WorldStats): boolean {
  return a.mobs === b.mobs && a.obstacles === b.obstacles && a.blocked === b.blocked && a.hasTarget === b.hasTarget;
}

export function evaluatePreview(scene: Scene, mode: Mode, x: number, y: number): Preview | null {
  const { world } = scene;
  let valid = false;
  let eraseCandidate: Preview['eraseCandidate'] = null;

  const terrain = terrainOfMode(mode);
  if (terrain) {
    valid = world.canPlaceTerrain(x, y);
    eraseCandidate = world.terrainAt(x, y, terrain);
    return { mode, x, y, valid, eraseCandidate, patrolAnchor: world.getPatrolAnchor() };
  }

  switch (mode) {
    case 'target':
    case 'start':
      valid = scene.canPlaceTarget(x, y);
      break;
    case 'mob':
      if (scene.kind === 'sandbox') {
        valid = world.canPlaceMob(x, y);
        eraseCandidate = world.mobAt(x, y);
      }
      break;
    case 'obstacle':
      valid = world.canPlaceWall(x, y);
      eraseCandidate = world.wallAt(x, y);
      break;
    case 'movingObstacle':
      valid = world.canPlaceMovingObstacle(x, y);
      eraseCandidate = world.movingObstacleAt(x, y);
      break;
    case 'patrolObstacle':
      valid = world.canPlacePatrolObstacle(x, y);
      eraseCandidate = world.getPatrolAnchor() ? null : world.movingObstacleAt(x, y);
      break;
  }

  return { mode, x, y, valid, eraseCandidate, patrolAnchor: world.getPatrolAnchor() };
}
