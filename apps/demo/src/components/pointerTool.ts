import { type Mode, terrainOfMode } from '../theme.js';
import type { Scene } from '../world/scene.js';

/** Right button erases the element the current mode places. */
export function eraseAt(scene: Scene, mode: Mode, x: number, y: number, isDrag: boolean): void {
  const { world } = scene;
  const terrain = terrainOfMode(mode);
  if (terrain) {
    world.eraseTerrain(x, y);
    return;
  }
  switch (mode) {
    case 'obstacle':
      world.eraseWall(x, y);
      break;
    case 'movingObstacle':
      if (!isDrag) {
        world.removeMovingObstacle(x, y);
      }
      break;
    case 'patrolObstacle':
      // A pending anchor falls first; only without one does the
      // click remove the patrol obstacle under the cursor.
      if (world.getPatrolAnchor()) {
        world.cancelPatrolAnchor();
      } else if (!isDrag) {
        world.removeMovingObstacle(x, y);
      }
      break;
    case 'mob':
      if (!isDrag && scene.kind === 'sandbox') {
        world.removeMob(x, y);
      }
      break;
  }
}

export function placeAt(
  scene: Scene,
  mode: Mode,
  x: number,
  y: number,
  onTargetPlaced: () => void,
  isDrag: boolean,
): void {
  const { world } = scene;
  const terrain = terrainOfMode(mode);
  if (terrain) {
    world.paintTerrain(x, y, terrain);
    return;
  }
  switch (mode) {
    case 'target':
      if (scene.setTargetAt(x, y)) {
        onTargetPlaced();
      }
      break;
    case 'start':
      if (scene.kind === 'crowds') {
        scene.setStartAt(x, y);
      }
      break;
    case 'mob':
      if (!isDrag && scene.kind === 'sandbox') {
        world.addMob(x, y);
      }
      break;
    case 'obstacle':
      world.paintWall(x, y);
      break;
    case 'movingObstacle':
      if (!isDrag) {
        world.addMovingObstacle(x, y);
      }
      break;
    case 'patrolObstacle':
      // First click anchors endpoint A, the second spawns the obstacle.
      if (!isDrag) {
        world.addPatrolObstacle(x, y);
      }
      break;
  }
}
