import type { Waypoint } from '@leptoquark1/openage-pfadfinder';
import { CROWD_PARAMETERS, type CrowdSettings, type CrowdSettingsPatch, type OptionGroup } from './crowd.js';
import type { GroupConfig } from './scene.js';
import { TERRAINS, type TerrainId } from './terrain.js';

export const SHARE_HASH_PREFIX = '#scene=';

const SHARE_VERSION = 1;
const MAX_MAP_SIZE = 512;
const MAX_OBSTACLES = 256;
const MAX_GROUPS = 12;
const MAX_MOBS = 2000;
const MAX_GROUP_NAME = 40;
const MAX_DECODED_BYTES = 1_000_000;
const MAX_ENCODED_LENGTH = 200_000;
const DECOMPRESS_INPUT_SLICE = 16_384;

const WALL_CHAR = '#';
const FREE_CHAR = '.';
const TERRAIN_CHARS: Record<TerrainId, string> = { sand: 's', forest: 'f', mud: 'm', swamp: 'w' };

const SELECTIONS = {
  guidance: ['flow', 'path'],
  solver: ['socialForce', 'orca'],
  targets: ['cellCenter', 'slots'],
  arrival: ['hold', 'stepAsideReturnHome'],
  sideRule: ['right', 'left', 'off'],
  math: ['native', 'strict'],
} as const;

export interface SharedPatrol {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

export interface SharedObstacle {
  readonly x: number;
  readonly y: number;
  readonly patrol?: SharedPatrol;
}

export interface SharedLayout {
  readonly map: readonly string[];
  readonly obstacles: readonly SharedObstacle[];
}

export interface SharedMob {
  readonly x: number;
  readonly y: number;
  readonly speed: number;
}

interface SharedSceneBase extends SharedLayout {
  readonly version: typeof SHARE_VERSION;
}

export interface SharedCrowdScene extends SharedSceneBase {
  readonly scene: 'crowds';
  readonly settings: CrowdSettingsPatch;
  readonly groups: readonly GroupConfig[];
}

export interface SharedSandbox extends SharedSceneBase {
  readonly scene: 'sandbox' | 'crowdSandbox';
  readonly target: Waypoint | null;
  readonly mobs: readonly SharedMob[];
}

export type SharedScene = SharedCrowdScene | SharedSandbox;

export function mapChar(wall: boolean, terrainCost: number): string {
  if (wall) {
    return WALL_CHAR;
  }
  const terrain = TERRAINS.find(t => t.cost === terrainCost);
  return terrain ? TERRAIN_CHARS[terrain.id] : FREE_CHAR;
}

export function mapCell(char: string): { readonly wall: boolean; readonly terrainCost: number | null } {
  const terrain = TERRAINS.find(t => TERRAIN_CHARS[t.id] === char);
  return { wall: char === WALL_CHAR, terrainCost: terrain?.cost ?? null };
}

export function sharedSandbox(
  scene: SharedSandbox['scene'],
  layout: SharedLayout,
  target: Waypoint | null,
  mobs: readonly SharedMob[],
): SharedSandbox {
  return { version: SHARE_VERSION, scene, ...layout, target, mobs };
}

export function sharedCrowdScene(
  settings: CrowdSettings,
  layout: SharedLayout,
  groups: readonly GroupConfig[],
): SharedCrowdScene {
  const { guidance, solver, targets, arrival, sideRule, congestion, math, planningInterval } = settings;
  const options = Object.fromEntries(
    (Object.keys(CROWD_PARAMETERS) as OptionGroup[]).map(group => {
      const values = settings.options[group] as unknown as Record<string, number | boolean>;
      return [group, Object.fromEntries(CROWD_PARAMETERS[group].parameters.map(({ key }) => [key, values[key]]))];
    }),
  );
  return {
    version: SHARE_VERSION,
    scene: 'crowds',
    settings: { guidance, solver, targets, arrival, sideRule, congestion, math, planningInterval, options },
    ...layout,
    groups,
  };
}

export async function encodeShareHash(scene: SharedScene): Promise<string> {
  const compressed = await transform(
    new TextEncoder().encode(JSON.stringify(scene)),
    new CompressionStream('deflate-raw'),
  );
  const encoded = toBase64Url(compressed);
  if (encoded.length > MAX_ENCODED_LENGTH) {
    throw new Error('This scene is too large for a share link. Copy the JSON instead.');
  }
  return SHARE_HASH_PREFIX + encoded;
}

export async function decodeShareHash(hash: string): Promise<SharedScene> {
  const encoded = hash.slice(hash.indexOf(SHARE_HASH_PREFIX) + SHARE_HASH_PREFIX.length);
  if (encoded.length > MAX_ENCODED_LENGTH) {
    throw new Error('The link is damaged or incomplete.');
  }
  let value: unknown;
  try {
    const bytes = await decompressCapped(fromBase64Url(encoded), MAX_DECODED_BYTES);
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('The link is damaged or incomplete.');
  }
  return parseSharedScene(value);
}

export async function parseShareInput(text: string): Promise<SharedScene> {
  const input = text.trim();
  if (input.includes(SHARE_HASH_PREFIX)) {
    return decodeShareHash(input);
  }
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    throw new Error('Paste a share link or the JSON of a scene.');
  }
  return parseSharedScene(value);
}

export function parseSharedScene(value: unknown): SharedScene {
  const scene = record(value, 'scene');
  if (scene.version !== SHARE_VERSION) {
    throw new Error(`Unsupported scene version ${String(scene.version)}.`);
  }
  const layout = {
    version: SHARE_VERSION,
    map: parseMap(scene.map),
    obstacles: list(scene.obstacles, 'obstacles', MAX_OBSTACLES).map(parseObstacle),
  } as const;
  const kind = oneOf(scene.scene ?? 'crowds', ['crowds', 'sandbox', 'crowdSandbox'], 'scene');
  if (kind !== 'crowds') {
    return {
      ...layout,
      scene: kind,
      target: scene.target === null || scene.target === undefined ? null : parseCell(scene.target, 'target'),
      mobs: list(scene.mobs, 'mobs', MAX_MOBS).map(parseMob),
    };
  }
  return {
    ...layout,
    scene: 'crowds',
    settings: parseSettings(record(scene.settings, 'settings')),
    groups: parseGroups(scene.groups),
  };
}

function parseMob(value: unknown): SharedMob {
  const mob = record(value, 'mob');
  return { x: finite(mob.x, 'mob.x'), y: finite(mob.y, 'mob.y'), speed: finite(mob.speed, 'mob.speed') };
}

function parseSettings(settings: Record<string, unknown>): CrowdSettingsPatch {
  const selections = Object.fromEntries(
    Object.entries(SELECTIONS).map(([key, allowed]) => [key, oneOf(settings[key], allowed as readonly string[], key)]),
  );
  const options = record(settings.options, 'settings.options');
  return {
    ...(selections as Pick<CrowdSettings, keyof typeof SELECTIONS>),
    congestion: boolean(settings.congestion, 'congestion'),
    planningInterval: finite(settings.planningInterval, 'planningInterval'),
    options: Object.fromEntries(
      (Object.keys(CROWD_PARAMETERS) as OptionGroup[]).map(group => {
        const values = record(options[group] ?? {}, group);
        const parsed = CROWD_PARAMETERS[group].parameters
          .filter(({ key }) => values[key] !== undefined)
          .map(parameter => [
            parameter.key,
            parameter.kind === 'toggle'
              ? boolean(values[parameter.key], parameter.key)
              : finite(values[parameter.key], parameter.key),
          ]);
        return [group, Object.fromEntries(parsed)];
      }),
    ),
  };
}

function parseMap(value: unknown): string[] {
  const allowed = new Set([WALL_CHAR, FREE_CHAR, ...Object.values(TERRAIN_CHARS)]);
  return list(value, 'map', MAX_MAP_SIZE).map(row => {
    if (typeof row !== 'string' || row.length > MAX_MAP_SIZE || [...row].some(char => !allowed.has(char))) {
      throw new Error('The map may only contain rows of ".", "#", "s", "f", "m" and "w".');
    }
    return row;
  });
}

function parseObstacle(value: unknown): SharedObstacle {
  const obstacle = record(value, 'obstacle');
  const position = { x: finite(obstacle.x, 'obstacle.x'), y: finite(obstacle.y, 'obstacle.y') };
  if (obstacle.patrol === undefined) {
    return position;
  }
  const patrol = record(obstacle.patrol, 'obstacle.patrol');
  return {
    ...position,
    patrol: {
      ax: finite(patrol.ax, 'patrol.ax'),
      ay: finite(patrol.ay, 'patrol.ay'),
      bx: finite(patrol.bx, 'patrol.bx'),
      by: finite(patrol.by, 'patrol.by'),
    },
  };
}

function parseGroups(value: unknown): GroupConfig[] {
  const groups = list(value, 'groups', MAX_GROUPS).map(item => {
    const group = record(item, 'group');
    if (typeof group.name !== 'string' || group.name.length > MAX_GROUP_NAME) {
      throw new Error(`A group name must be text of at most ${MAX_GROUP_NAME} characters.`);
    }
    if (typeof group.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(group.color)) {
      throw new Error('A group color must look like #4FD1C5.');
    }
    return {
      name: group.name,
      color: group.color,
      start: parseCell(group.start, 'group.start'),
      goal: parseCell(group.goal, 'group.goal'),
      count: finite(group.count, 'group.count'),
      speed: finite(group.speed, 'group.speed'),
      speedVariance: finite(group.speedVariance, 'group.speedVariance'),
      delay: finite(group.delay, 'group.delay'),
    };
  });
  if (groups.length === 0) {
    throw new Error('A scene needs at least one group.');
  }
  return groups;
}

function parseCell(value: unknown, name: string): Waypoint {
  const cell = record(value, name);
  const ne = finite(cell.ne, `${name}.ne`);
  const se = finite(cell.se, `${name}.se`);
  if (!Number.isInteger(ne) || !Number.isInteger(se) || ne < 0 || se < 0) {
    throw new Error(`${name} must be a cell with non-negative whole coordinates.`);
  }
  return { ne, se };
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${name} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function list(value: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) {
    throw new Error(`${name} must be a list of at most ${max} entries.`);
  }
  return value;
}

function finite(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${name} must be a number.`);
  }
  return value;
}

function boolean(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') {
    throw new Error(`${name} must be true or false.`);
  }
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], name: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new Error(`${name} must be one of ${allowed.join(', ')}.`);
  }
  return value as T;
}

async function transform(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const output = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(output).arrayBuffer());
}

async function decompressCapped(bytes: Uint8Array<ArrayBuffer>, limit: number): Promise<Uint8Array> {
  let next = 0;
  const input = new ReadableStream<BufferSource>({
    pull(controller) {
      if (next >= bytes.length) {
        controller.close();
        return;
      }
      const end = Math.min(next + DECOMPRESS_INPUT_SLICE, bytes.length);
      controller.enqueue(bytes.subarray(next, end));
      next = end;
    },
  });
  const reader = input.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const result = await reader.read();
    if (result.done) {
      break;
    }
    total += result.value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error();
    }
    chunks.push(result.value);
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
}
