import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { HEIGHT_SCALE, WALL_HEIGHT, WorldScene3d } from '../src/view/scene3d.js';
import { HEIGHT_MAX } from '../src/world/elevation.js';
import { CELL_SIZE, World } from '../src/world/world.js';

const COLS = 16;
const ROWS = 16;
const px = (cell: number) => cell * CELL_SIZE + CELL_SIZE / 2;

function sceneOf(world: World): WorldScene3d {
  const scene = new WorldScene3d();
  scene.sync(world, { showFlow: true, showTraces: true }, null);
  return scene;
}

function cameraAt(position: Vector3, target: Vector3): PerspectiveCamera {
  const camera = new PerspectiveCamera(40, 16 / 9, 0.1, 1000);
  camera.position.copy(position);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
}

function pickPoint(scene: WorldScene3d, camera: PerspectiveCamera, point: Vector3): { ne: number; se: number } | null {
  const ndc = point.clone().project(camera);
  const position = scene.pick(ndc.x, ndc.y, camera);
  return position && { ne: Math.floor(position.x / CELL_SIZE), se: Math.floor(position.y / CELL_SIZE) };
}

function hillWorld(): World {
  const world = new World();
  world.resize(COLS, ROWS);
  world.setHeights(
    Float32Array.from({ length: COLS * ROWS }, (_, idx) => {
      const ne = idx % COLS;
      const se = Math.floor(idx / COLS);
      return ne >= 5 && ne <= 10 && se >= 6 && se <= 8 ? HEIGHT_MAX : 0;
    }),
  );
  return world;
}

const frontCamera = () => cameraAt(new Vector3(8, 14, 24), new Vector3(8, 0, 6));

describe('3D scene', () => {
  it('lays the surface on the corner heights', () => {
    const scene = sceneOf(hillWorld());
    expect(scene.surfaceHeight(8, 8)).toBeCloseTo(HEIGHT_MAX * HEIGHT_SCALE);
    expect(scene.surfaceHeight(1, 1)).toBe(0);
  });

  it('picks every cell of flat ground at its center', () => {
    const world = new World();
    world.resize(COLS, ROWS);
    const scene = sceneOf(world);
    const camera = cameraAt(new Vector3(20, 18, 26), new Vector3(8, 0, 8));
    for (let se = 0; se < ROWS; se++) {
      for (let ne = 0; ne < COLS; ne++) {
        expect(pickPoint(scene, camera, new Vector3(ne + 0.5, 0, se + 0.5))).toEqual({ ne, se });
      }
    }
  });

  it('picks nothing when the ray misses the world', () => {
    const world = new World();
    world.resize(COLS, ROWS);
    const scene = sceneOf(world);
    const camera = cameraAt(new Vector3(8, 5, 30), new Vector3(8, 20, 0));
    expect(scene.pick(0, 0, camera)).toBeNull();
  });

  it('picks the hill in front instead of the hidden cell behind it, and the hilltop itself', () => {
    const scene = sceneOf(hillWorld());
    const camera = frontCamera();
    const hidden = pickPoint(scene, camera, new Vector3(8.5, 0, 2.5))!;
    expect(hidden.ne).toBeGreaterThanOrEqual(5);
    expect(hidden.ne).toBeLessThanOrEqual(10);
    expect(hidden.se).toBeGreaterThanOrEqual(5);
    expect(hidden.se).toBeLessThanOrEqual(9);
    expect(pickPoint(scene, camera, new Vector3(8.5, HEIGHT_MAX * HEIGHT_SCALE, 7.5))).toEqual({ ne: 8, se: 7 });
  });

  it('picks a wall through the front face of its block', () => {
    const world = new World();
    world.resize(COLS, ROWS);
    world.paintWall(px(5), px(5));
    const scene = sceneOf(world);
    expect(pickPoint(scene, frontCamera(), new Vector3(5.5, WALL_HEIGHT * 0.8, 6))).toEqual({ ne: 5, se: 5 });
  });

  it('picks the moved surface after the heights change', () => {
    const world = new World();
    world.resize(COLS, ROWS);
    const scene = sceneOf(world);
    const camera = frontCamera();
    expect(pickPoint(scene, camera, new Vector3(8.5, 0, 2.5))).toEqual({ ne: 8, se: 2 });

    world.setHeights(hillWorld().getHeights());
    scene.sync(world, { showFlow: false, showTraces: false }, null);
    expect(pickPoint(scene, camera, new Vector3(8.5, 0, 2.5))).not.toEqual({ ne: 8, se: 2 });
  });
});
