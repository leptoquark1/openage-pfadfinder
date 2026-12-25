import { COST_IMPASSABLE } from '@leptoquark1/openage-pfadfinder';
import { describe, expect, it } from 'vitest';
import { SandboxScene } from '../src/world/sandbox-scene.js';
import { CrowdScene } from '../src/world/scene.js';
import {
  decodeShareHash,
  encodeShareHash,
  parseShareInput,
  parseSharedScene,
  sharedSandbox,
  SHARE_HASH_PREFIX,
  type SharedSandbox,
  type SharedScene,
} from '../src/world/share.js';
import { CELL_SIZE } from '../src/world/world.js';

const px = (cell: number) => cell * CELL_SIZE + CELL_SIZE / 2;

function customScene(): CrowdScene {
  const scene = new CrowdScene();
  scene.resize(40, 24);
  scene.applyTemplate('parking');
  scene.world.setCrowdSettings({
    solver: 'orca',
    options: { orca: { timeHorizon: 3.5 }, sideRule: { overtake: false } },
  });
  scene.world.paintWall(px(10), px(5));
  scene.world.paintTerrain(px(11), px(5), 'swamp');
  scene.world.addMovingObstacle(px(30), px(18));
  return scene;
}

function roundTrip(shared: SharedScene, cols = 40, rows = 24): CrowdScene {
  const scene = new CrowdScene();
  scene.importScene(shared);
  scene.resize(cols, rows);
  return scene;
}

describe('scene sharing', () => {
  it('restores settings, groups, map and obstacles imported before the first resize', () => {
    const shared = customScene().exportScene();
    const restored = roundTrip(shared).exportScene();
    expect(restored).toEqual(shared);
    expect(restored.map[5]!.slice(10, 12)).toBe('#w');
    expect(restored.settings.options?.orca?.timeHorizon).toBe(3.5);
    expect(restored.settings.options?.sideRule?.overtake).toBe(false);
  });

  it('applies the settings before the first resize, so panels mounted meanwhile show them', () => {
    const scene = new CrowdScene();
    scene.importScene(customScene().exportScene());
    expect(scene.world.getCrowdSettings().options.orca.timeHorizon).toBe(3.5);
  });

  it('survives the link encoding and the JSON text', async () => {
    const shared = customScene().exportScene();
    const hash = await encodeShareHash(shared);
    expect(hash.startsWith(SHARE_HASH_PREFIX)).toBe(true);
    expect(await decodeShareHash(hash)).toEqual(shared);
    expect(await parseShareInput(`https://example.test/demo/${hash}`)).toEqual(shared);
    expect(await parseShareInput(JSON.stringify(shared, null, 2))).toEqual(shared);
  });

  it('clips a scene shared from a larger screen', () => {
    const scene = customScene();
    scene.world.paintWall(px(39), px(23));
    const restored = roundTrip(scene.exportScene(), 16, 16).exportScene();
    expect(restored.map).toHaveLength(16);
    expect(restored.map.every(row => row.length === 16)).toBe(true);
    expect(restored.obstacles).toHaveLength(0);
    for (const group of restored.groups) {
      expect(group.start.ne).toBeLessThan(16);
      expect(group.goal.se).toBeLessThan(16);
    }
  });

  it('clamps out-of-range parameter values', () => {
    const shared = customScene().exportScene();
    const tampered = { ...shared, settings: { ...shared.settings, options: { orca: { timeHorizon: 1e9 } } } };
    const restored = roundTrip(parseSharedScene(tampered)).exportScene();
    expect(restored.settings.options?.orca?.timeHorizon).toBe(10);
  });

  type Tamper = (scene: { version: number; map: string[]; groups: { color: string }[]; settings: object }) => void;

  it.each<[string, Tamper]>([
    ['an unknown version', scene => (scene.version = 2)],
    ['an unknown map character', scene => (scene.map[0] = '..x')],
    ['a group color that is not a hex color', scene => (scene.groups[0]!.color = 'red;')],
    ['no groups', scene => (scene.groups = [])],
    ['an unknown solver', scene => (scene.settings = { ...scene.settings, solver: 'magic' })],
  ])('rejects %s', (_, tamper) => {
    const scene = structuredClone(customScene().exportScene()) as unknown as Parameters<Tamper>[0];
    tamper(scene);
    expect(() => parseSharedScene(scene)).toThrow();
  });

  it('counts a scene as customized only after an edit, until the next reset', () => {
    const scene = new CrowdScene();
    expect(scene.isCustomized()).toBe(false);
    scene.resize(40, 24);
    expect(scene.isCustomized()).toBe(false);
    scene.world.addMovingObstacle(px(30), px(18));
    expect(scene.isCustomized()).toBe(true);
    scene.reset();
    expect(scene.isCustomized()).toBe(false);
    scene.world.setCrowdSettings({ options: { orca: { timeHorizon: 3.5 } } });
    expect(scene.isCustomized()).toBe(true);
    scene.world.setCrowdSettings({ options: { orca: { timeHorizon: 1 } } });
    expect(scene.isCustomized()).toBe(false);
  });

  it('keeps an untouched scene un-customized when a resize clamps the template', () => {
    const scene = new CrowdScene();
    scene.resize(40, 24);
    expect(scene.isCustomized()).toBe(false);
    scene.resize(20, 12);
    expect(scene.isCustomized()).toBe(false);
  });

  it('still reports a customized scene after a resize', () => {
    const scene = new CrowdScene();
    scene.resize(40, 24);
    scene.world.setCrowdSettings({ options: { orca: { timeHorizon: 3.5 } } });
    expect(scene.isCustomized()).toBe(true);
    scene.resize(20, 12);
    expect(scene.isCustomized()).toBe(true);
  });

  it('shares the sandbox with its target and mobs', async () => {
    const sandbox = new SandboxScene();
    sandbox.resize(40, 24);
    expect(sandbox.isCustomized()).toBe(false);
    sandbox.world.paintWall(px(10), px(5));
    sandbox.world.paintTerrain(px(12), px(7), 'mud');
    sandbox.world.addMovingObstacle(px(30), px(18));
    sandbox.setTargetAt(px(20), px(12));
    sandbox.world.addMob(px(3), px(3));
    sandbox.world.addMob(px(4), px(9));
    expect(sandbox.isCustomized()).toBe(true);

    const shared = sandbox.exportScene();
    const loaded = await parseShareInput(await encodeShareHash(shared));
    const restored = new SandboxScene();
    restored.importScene(loaded);
    restored.resize(40, 24);
    expect(restored.exportScene()).toEqual(shared);
    expect(restored.world.getTarget()).toEqual({ ne: 20, se: 12 });
    expect(restored.world.getMobs()).toHaveLength(2);
  });

  it('places imported mobs on the nearest free cell instead of dropping them', () => {
    const sandbox = new SandboxScene();
    sandbox.resize(40, 24);
    sandbox.world.paintWall(px(7), px(7));
    const shared: SharedSandbox = {
      ...(sandbox.exportScene() as SharedSandbox),
      mobs: [
        { x: 5, y: 5, speed: 3 },
        { x: 5, y: 5, speed: 3 },
        { x: 7, y: 7, speed: 3 },
      ],
    };
    const restored = new SandboxScene();
    restored.importScene(shared);
    restored.resize(40, 24);
    const mobs = restored.world.getMobs();
    expect(mobs).toHaveLength(3);
    const wallCell = Math.floor(mobs[2]!.x / CELL_SIZE) + Math.floor(mobs[2]!.y / CELL_SIZE) * 40;
    expect(restored.world.getStaticCost()[wallCell]).not.toBe(COST_IMPASSABLE);
  });

  it('keeps off-center mob positions instead of snapping them to the cell center', () => {
    const sandbox = new SandboxScene();
    sandbox.resize(40, 24);
    const shared: SharedSandbox = {
      ...(sandbox.exportScene() as SharedSandbox),
      mobs: [
        { x: 5.125, y: 5.875, speed: 3 },
        { x: 5.8, y: 5.2, speed: 3 },
      ],
    };
    const restored = new SandboxScene();
    restored.importScene(shared);
    restored.resize(40, 24);
    expect(restored.world.getMobs().map(({ x, y }) => ({ x, y }))).toEqual([
      { x: 5.125 * CELL_SIZE, y: 5.875 * CELL_SIZE },
      { x: 5.8 * CELL_SIZE, y: 5.2 * CELL_SIZE },
    ]);
    expect(restored.exportScene()).toEqual(shared);
  });

  it('clips sandbox mobs that fall outside the smaller view', () => {
    const sandbox = new SandboxScene();
    sandbox.resize(40, 24);
    const shared: SharedSandbox = {
      ...(sandbox.exportScene() as SharedSandbox),
      mobs: [
        { x: 31.5, y: 5.5, speed: 3 },
        { x: 34.5, y: 5.5, speed: 3 },
        { x: 38.5, y: 6.5, speed: 3 },
        { x: 41.5, y: 5.5, speed: 3 },
        { x: 50.5, y: 5.5, speed: 3 },
      ],
    };
    const restored = new SandboxScene();
    restored.importScene(shared);
    restored.resize(33, 24);
    const mobs = restored.world.getMobs();
    expect(mobs).toHaveLength(1);
    expect(mobs[0]!.x).toBe(31.5 * CELL_SIZE);
    expect(mobs[0]!.y).toBe(5.5 * CELL_SIZE);
  });

  it('keeps the sandbox variant in the shared scene', async () => {
    const sandbox = new SandboxScene();
    sandbox.world.setCrowdHandling(false);
    expect(sandbox.exportScene().scene).toBe('sandbox');
    sandbox.world.setCrowdHandling(true);
    const shared = sandbox.exportScene() as SharedSandbox;
    expect(shared.scene).toBe('crowdSandbox');

    const restored = new SandboxScene();
    restored.world.setCrowdHandling(false);
    restored.importScene(await parseShareInput(JSON.stringify(shared)));
    expect(restored.world.hasCrowdHandling()).toBe(true);
    restored.importScene({ ...shared, scene: 'sandbox' });
    expect(restored.world.hasCrowdHandling()).toBe(false);
  });

  it('reads a scene without a scene field as a Crowds scene', () => {
    const { scene: _scene, ...withoutKind } = customScene().exportScene();
    expect(parseSharedScene(withoutKind).scene).toBe('crowds');
  });

  it('keeps each scene to its own kind', () => {
    expect(() => new SandboxScene().importScene(customScene().exportScene())).toThrow();
    expect(() => new CrowdScene().importScene(new SandboxScene().exportScene())).toThrow();
  });

  it('rejects a damaged link', async () => {
    await expect(decodeShareHash(`${SHARE_HASH_PREFIX}not-a-scene`)).rejects.toThrow('damaged');
  });

  it('rejects a decompression bomb before it buffers the expanded payload', async () => {
    const bomb = new Uint8Array(4_000_000).fill(65);
    const stream = new Blob([bomb as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    const hash =
      SHARE_HASH_PREFIX +
      btoa(Array.from(compressed, byte => String.fromCharCode(byte)).join(''))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    await expect(decodeShareHash(hash)).rejects.toThrow('damaged');
  });

  it('rejects a share link whose encoded part is too long', async () => {
    await expect(decodeShareHash(`${SHARE_HASH_PREFIX}${'A'.repeat(3_000_000)}`)).rejects.toThrow('damaged');
  });

  it('rejects encoding a scene whose link would exceed the length cap', async () => {
    let seed = 1;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const map = Array.from({ length: 512 }, () =>
      Array.from({ length: 512 }, () => String.fromCharCode(32 + Math.floor(rand() * 95))).join(''),
    );
    const scene = sharedSandbox('sandbox', { map, obstacles: [] }, null, []);
    await expect(encodeShareHash(scene)).rejects.toThrow('too large');
  });
});
