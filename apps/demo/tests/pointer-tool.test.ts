import { describe, expect, it } from 'vitest';
import { eraseAt, placeAt } from '../src/components/pointerTool.js';
import { SandboxScene } from '../src/world/sandbox-scene.js';
import { CrowdScene } from '../src/world/scene.js';
import { CELL_SIZE } from '../src/world/world.js';

const px = (cell: number) => cell * CELL_SIZE + CELL_SIZE / 2;
const noop = () => {};

function sandbox(): SandboxScene {
  const scene = new SandboxScene();
  scene.resize(24, 16);
  return scene;
}

describe('pointer tool', () => {
  it('places and erases a wall with the obstacle mode', () => {
    const scene = sandbox();
    const w = scene.world;
    placeAt(scene, 'obstacle', px(6), px(6), noop, false);
    expect(w.wallAt(px(6), px(6))).toEqual({ ne: 6, se: 6 });
    eraseAt(scene, 'obstacle', px(6), px(6), false);
    expect(w.wallAt(px(6), px(6))).toBeNull();
  });

  it('places and erases a mob', () => {
    const scene = sandbox();
    const w = scene.world;
    placeAt(scene, 'mob', px(6), px(6), noop, false);
    expect(w.getMobs()).toHaveLength(1);
    eraseAt(scene, 'mob', px(6), px(6), false);
    expect(w.getMobs()).toHaveLength(0);
  });

  it('places and erases a moving obstacle', () => {
    const scene = sandbox();
    const w = scene.world;
    placeAt(scene, 'movingObstacle', px(6), px(6), noop, false);
    expect(w.getObstacles()).toHaveLength(1);
    eraseAt(scene, 'movingObstacle', px(6), px(6), false);
    expect(w.getObstacles()).toHaveLength(0);
  });

  it('places and erases terrain', () => {
    const scene = sandbox();
    const w = scene.world;
    placeAt(scene, 'sand', px(6), px(6), noop, false);
    expect(w.terrainAt(px(6), px(6), 'sand')).toEqual({ ne: 6, se: 6 });
    eraseAt(scene, 'sand', px(6), px(6), false);
    expect(w.terrainAt(px(6), px(6), 'sand')).toBeNull();
  });

  it('fires onTargetPlaced only when the target was placed', () => {
    const scene = sandbox();
    const w = scene.world;
    let placed = 0;
    placeAt(scene, 'target', px(6), px(6), () => placed++, false);
    expect(w.getTarget()).toEqual({ ne: 6, se: 6 });
    expect(placed).toBe(1);

    placeAt(scene, 'obstacle', px(10), px(10), noop, false);
    placeAt(scene, 'target', px(10), px(10), () => placed++, false);
    expect(placed).toBe(1);
    expect(w.getTarget()).toEqual({ ne: 6, se: 6 });
  });

  it('erasing cancels a pending patrol anchor first, and removes the patrol obstacle only without an anchor', () => {
    const scene = sandbox();
    const w = scene.world;
    const ax = px(4);
    const ay = px(4);
    const bx = px(12);
    const by = px(4);

    placeAt(scene, 'patrolObstacle', ax, ay, noop, false);
    expect(w.getPatrolAnchor()).toEqual({ x: ax, y: ay });
    eraseAt(scene, 'patrolObstacle', ax, ay, false);
    expect(w.getPatrolAnchor()).toBeNull();
    expect(w.getObstacles()).toHaveLength(0);

    placeAt(scene, 'patrolObstacle', ax, ay, noop, false);
    placeAt(scene, 'patrolObstacle', bx, by, noop, false);
    expect(w.getPatrolAnchor()).toBeNull();
    expect(w.getObstacles()).toHaveLength(1);
    eraseAt(scene, 'patrolObstacle', ax, ay, false);
    expect(w.getObstacles()).toHaveLength(0);
  });

  it('start has an effect only in CrowdScene', () => {
    expect(() => placeAt(sandbox(), 'start', px(6), px(6), noop, false)).not.toThrow();

    const scene = new CrowdScene();
    scene.resize(40, 24);
    scene.step(0, 0);
    const group = scene.getGroups()[0]!;
    scene.selectGroup(group.id);
    placeAt(scene, 'start', px(10), px(10), noop, false);
    expect(scene.getGroups()[0]!.start).toEqual({ ne: 10, se: 10 });
  });

  it('drags paint walls and terrain, but only clicks place or remove click-only elements', () => {
    const scene = sandbox();
    const w = scene.world;
    placeAt(scene, 'obstacle', px(6), px(6), noop, true);
    expect(w.wallAt(px(6), px(6))).toEqual({ ne: 6, se: 6 });
    eraseAt(scene, 'obstacle', px(6), px(6), true);
    expect(w.wallAt(px(6), px(6))).toBeNull();

    placeAt(scene, 'sand', px(6), px(6), noop, true);
    expect(w.terrainAt(px(6), px(6), 'sand')).toEqual({ ne: 6, se: 6 });
    eraseAt(scene, 'sand', px(6), px(6), true);
    expect(w.terrainAt(px(6), px(6), 'sand')).toBeNull();

    placeAt(scene, 'mob', px(6), px(6), noop, true);
    expect(w.getMobs()).toHaveLength(0);
    placeAt(scene, 'mob', px(6), px(6), noop, false);
    eraseAt(scene, 'mob', px(6), px(6), true);
    expect(w.getMobs()).toHaveLength(1);
    eraseAt(scene, 'mob', px(6), px(6), false);
    expect(w.getMobs()).toHaveLength(0);

    placeAt(scene, 'movingObstacle', px(6), px(6), noop, true);
    expect(w.getObstacles()).toHaveLength(0);
    placeAt(scene, 'movingObstacle', px(6), px(6), noop, false);
    eraseAt(scene, 'movingObstacle', px(6), px(6), true);
    expect(w.getObstacles()).toHaveLength(1);
    eraseAt(scene, 'movingObstacle', px(6), px(6), false);
    expect(w.getObstacles()).toHaveLength(0);

    placeAt(scene, 'patrolObstacle', px(4), px(4), noop, true);
    expect(w.getPatrolAnchor()).toBeNull();
    placeAt(scene, 'patrolObstacle', px(4), px(4), noop, false);
    placeAt(scene, 'patrolObstacle', px(12), px(4), noop, true);
    expect(w.getObstacles()).toHaveLength(0);
    expect(w.getPatrolAnchor()).toEqual({ x: px(4), y: px(4) });
    eraseAt(scene, 'patrolObstacle', px(4), px(4), true);
    expect(w.getPatrolAnchor()).toBeNull();

    placeAt(scene, 'patrolObstacle', px(4), px(4), noop, false);
    placeAt(scene, 'patrolObstacle', px(12), px(4), noop, false);
    eraseAt(scene, 'patrolObstacle', px(4), px(4), true);
    expect(w.getObstacles()).toHaveLength(1);
    eraseAt(scene, 'patrolObstacle', px(4), px(4), false);
    expect(w.getObstacles()).toHaveLength(0);
  });
});
