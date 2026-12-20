import { describe, expect, it } from 'vitest';
import { eraseAt, placeAt } from '../src/components/pointerTool.js';
import { CrowdScene } from '../src/world/scene.js';
import { CELL_SIZE, World } from '../src/world/world.js';

const px = (cell: number) => cell * CELL_SIZE + CELL_SIZE / 2;
const noop = () => {};

function world(): World {
  const w = new World();
  w.resize(24, 16);
  return w;
}

describe('pointer tool', () => {
  it('places and erases a wall with the obstacle mode', () => {
    const w = world();
    placeAt(w, 'obstacle', px(6), px(6), noop, false);
    expect(w.wallAt(px(6), px(6))).toEqual({ ne: 6, se: 6 });
    eraseAt(w, 'obstacle', px(6), px(6), false);
    expect(w.wallAt(px(6), px(6))).toBeNull();
  });

  it('places and erases a mob', () => {
    const w = world();
    placeAt(w, 'mob', px(6), px(6), noop, false);
    expect(w.getMobs()).toHaveLength(1);
    eraseAt(w, 'mob', px(6), px(6), false);
    expect(w.getMobs()).toHaveLength(0);
  });

  it('places and erases a moving obstacle', () => {
    const w = world();
    placeAt(w, 'movingObstacle', px(6), px(6), noop, false);
    expect(w.getObstacles()).toHaveLength(1);
    eraseAt(w, 'movingObstacle', px(6), px(6), false);
    expect(w.getObstacles()).toHaveLength(0);
  });

  it('places and erases terrain', () => {
    const w = world();
    placeAt(w, 'sand', px(6), px(6), noop, false);
    expect(w.terrainAt(px(6), px(6), 'sand')).toEqual({ ne: 6, se: 6 });
    eraseAt(w, 'sand', px(6), px(6), false);
    expect(w.terrainAt(px(6), px(6), 'sand')).toBeNull();
  });

  it('fires onTargetPlaced only when the target was placed', () => {
    const w = world();
    let placed = 0;
    placeAt(w, 'target', px(6), px(6), () => placed++, false);
    expect(w.getTarget()).toEqual({ ne: 6, se: 6 });
    expect(placed).toBe(1);

    placeAt(w, 'obstacle', px(10), px(10), noop, false);
    placeAt(w, 'target', px(10), px(10), () => placed++, false);
    expect(placed).toBe(1);
    expect(w.getTarget()).toEqual({ ne: 6, se: 6 });
  });

  it('erasing cancels a pending patrol anchor first, and removes the patrol obstacle only without an anchor', () => {
    const w = world();
    const ax = px(4);
    const ay = px(4);
    const bx = px(12);
    const by = px(4);

    placeAt(w, 'patrolObstacle', ax, ay, noop, false);
    expect(w.getPatrolAnchor()).toEqual({ x: ax, y: ay });
    eraseAt(w, 'patrolObstacle', ax, ay, false);
    expect(w.getPatrolAnchor()).toBeNull();
    expect(w.getObstacles()).toHaveLength(0);

    placeAt(w, 'patrolObstacle', ax, ay, noop, false);
    placeAt(w, 'patrolObstacle', bx, by, noop, false);
    expect(w.getPatrolAnchor()).toBeNull();
    expect(w.getObstacles()).toHaveLength(1);
    eraseAt(w, 'patrolObstacle', ax, ay, false);
    expect(w.getObstacles()).toHaveLength(0);
  });

  it('start has an effect only in CrowdScene', () => {
    const w = world();
    expect(() => placeAt(w, 'start', px(6), px(6), noop, false)).not.toThrow();

    const scene = new CrowdScene();
    scene.resize(40, 24);
    scene.step(0, 0);
    const group = scene.getGroups()[0]!;
    scene.selectGroup(group.id);
    placeAt(scene, 'start', px(10), px(10), noop, false);
    expect(scene.getGroups()[0]!.start).toEqual({ ne: 10, se: 10 });
  });

  it('drags paint walls and terrain, but only clicks place or remove click-only elements', () => {
    const w = world();
    placeAt(w, 'obstacle', px(6), px(6), noop, true);
    expect(w.wallAt(px(6), px(6))).toEqual({ ne: 6, se: 6 });
    eraseAt(w, 'obstacle', px(6), px(6), true);
    expect(w.wallAt(px(6), px(6))).toBeNull();

    placeAt(w, 'sand', px(6), px(6), noop, true);
    expect(w.terrainAt(px(6), px(6), 'sand')).toEqual({ ne: 6, se: 6 });
    eraseAt(w, 'sand', px(6), px(6), true);
    expect(w.terrainAt(px(6), px(6), 'sand')).toBeNull();

    placeAt(w, 'mob', px(6), px(6), noop, true);
    expect(w.getMobs()).toHaveLength(0);
    placeAt(w, 'mob', px(6), px(6), noop, false);
    eraseAt(w, 'mob', px(6), px(6), true);
    expect(w.getMobs()).toHaveLength(1);
    eraseAt(w, 'mob', px(6), px(6), false);
    expect(w.getMobs()).toHaveLength(0);

    placeAt(w, 'movingObstacle', px(6), px(6), noop, true);
    expect(w.getObstacles()).toHaveLength(0);
    placeAt(w, 'movingObstacle', px(6), px(6), noop, false);
    eraseAt(w, 'movingObstacle', px(6), px(6), true);
    expect(w.getObstacles()).toHaveLength(1);
    eraseAt(w, 'movingObstacle', px(6), px(6), false);
    expect(w.getObstacles()).toHaveLength(0);

    placeAt(w, 'patrolObstacle', px(4), px(4), noop, true);
    expect(w.getPatrolAnchor()).toBeNull();
    placeAt(w, 'patrolObstacle', px(4), px(4), noop, false);
    placeAt(w, 'patrolObstacle', px(12), px(4), noop, true);
    expect(w.getObstacles()).toHaveLength(0);
    expect(w.getPatrolAnchor()).toEqual({ x: px(4), y: px(4) });
    eraseAt(w, 'patrolObstacle', px(4), px(4), true);
    expect(w.getPatrolAnchor()).toBeNull();

    placeAt(w, 'patrolObstacle', px(4), px(4), noop, false);
    placeAt(w, 'patrolObstacle', px(12), px(4), noop, false);
    eraseAt(w, 'patrolObstacle', px(4), px(4), true);
    expect(w.getObstacles()).toHaveLength(1);
    eraseAt(w, 'patrolObstacle', px(4), px(4), false);
    expect(w.getObstacles()).toHaveLength(0);
  });
});
