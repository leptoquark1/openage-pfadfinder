import type { Grid, Waypoint } from '@leptoquark1/openage-pfadfinder';
import {
  COST_IMPASSABLE,
  COST_MIN,
  FLOW_DIR_MASK,
  FLOW_LOS_MASK,
  FLOW_PATHABLE_MASK,
  FlowDir,
} from '@leptoquark1/openage-pfadfinder';
import { COLORS, MODES, TERRAIN_COLORS, TERRAIN_ICON_ALPHA, TERRAIN_ICON_PATHS, terrainOfMode } from '../theme.js';
import {
  CELL_SIZE,
  MOB_RADIUS,
  type Mob,
  type MovingObstacle,
  OBSTACLE_SIZE,
  type PatrolRoute,
  SECTOR_SIZE,
  type World,
} from '../world/world.js';
import type { CrowdScene, Scene } from '../world/scene.js';
import { type TerrainId, terrainByCost } from '../world/terrain.js';
import type { CanvasPoint } from './canvasPointer.js';
import { type Preview, snapsToCell } from './canvasPreview.js';
import { drawCanvasTitle } from './canvasTitle.js';

const FLOW_VECTORS: Record<number, readonly [number, number]> = {
  [FlowDir.NORTH]: [0, -1],
  [FlowDir.NORTH_EAST]: [0.7, -0.7],
  [FlowDir.EAST]: [1, 0],
  [FlowDir.SOUTH_EAST]: [0.7, 0.7],
  [FlowDir.SOUTH]: [0, 1],
  [FlowDir.SOUTH_WEST]: [-0.7, 0.7],
  [FlowDir.WEST]: [-1, 0],
  [FlowDir.NORTH_WEST]: [-0.7, -0.7],
};

/** Preview colors — green for valid placements of modes without a legend color, red when a placement fails. */
const PREVIEW_OK = '#3FBF7F';
const PREVIEW_OK_FILL = 'rgba(63, 191, 127, 0.02)';
const PREVIEW_BAD = '#E5484D';
const PREVIEW_BAD_FILL = 'rgba(229, 72, 77, 0.18)';

/** Opacity of the terrain fill, low enough to keep the flow strokes readable. */
const TERRAIN_ALPHA = 0.32;

export function draw(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  width: number,
  height: number,
  showFlow: boolean,
  showTraces: boolean,
  showAnchors: boolean,
  preview: Preview | null,
  previewOffset: CanvasPoint,
): void {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, width, height);
  drawCanvasTitle(ctx, width);

  const { world } = scene;
  drawTerrain(ctx, world);
  drawGrid(ctx, width, height);

  const grid = world.getGrid();
  if (grid) {
    drawSectorBorders(ctx, grid, width, height);
    if (showFlow) {
      drawFlowField(ctx, world, grid);
    }
  }

  drawWalls(ctx, world);
  drawObstacles(ctx, world);
  drawTarget(ctx, world);
  if (scene.kind === 'crowds') {
    drawGroups(ctx, scene);
  }
  if (showTraces) {
    drawPatrolRoutes(ctx, world);
    drawTraces(ctx, scene);
  }
  if (showAnchors) {
    drawAnchors(ctx, scene);
  }
  drawMobs(ctx, scene);
  if (preview) {
    ctx.save();
    if (snapsToCell(preview)) {
      ctx.translate(previewOffset.x, previewOffset.y);
    }
    drawPreview(ctx, preview);
    ctx.restore();
  }
}

function drawGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= width; x += CELL_SIZE) {
    const lineX = Math.min(x + 0.5, width - 0.5);
    ctx.moveTo(lineX, 0);
    ctx.lineTo(lineX, height);
  }
  for (let y = 0; y <= height; y += CELL_SIZE) {
    const lineY = Math.min(y + 0.5, height - 0.5);
    ctx.moveTo(0, lineY);
    ctx.lineTo(width, lineY);
  }
  ctx.stroke();
}

function drawSectorBorders(ctx: CanvasRenderingContext2D, grid: Grid, width: number, height: number): void {
  const size = grid.getSize();
  const step = SECTOR_SIZE * CELL_SIZE;
  ctx.strokeStyle = COLORS.sector;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= size.width; x++) {
    ctx.moveTo(x * step + 0.5, 0);
    ctx.lineTo(x * step + 0.5, height);
  }
  for (let y = 0; y <= size.height; y++) {
    ctx.moveTo(0, y * step + 0.5);
    ctx.lineTo(width, y * step + 0.5);
  }
  ctx.stroke();
}

/** The library's flow fields of the routes in use — one short stroke per pathable cell. */
function drawFlowField(ctx: CanvasRenderingContext2D, world: World, grid: Grid): void {
  const fields = world.getFlowOverlay();
  if (fields.size === 0) {
    return;
  }

  ctx.lineWidth = 1;
  for (const sector of grid.getSectors()) {
    const cells = fields.get(sector.getId());
    if (!cells) {
      continue;
    }

    const position = sector.getPosition();
    const originX = position.x * SECTOR_SIZE * CELL_SIZE;
    const originY = position.y * SECTOR_SIZE * CELL_SIZE;
    drawSectorFlow(ctx, cells, originX, originY);
  }
}

function drawSectorFlow(ctx: CanvasRenderingContext2D, cells: Uint8Array, originX: number, originY: number): void {
  for (let y = 0; y < SECTOR_SIZE; y++) {
    for (let x = 0; x < SECTOR_SIZE; x++) {
      const cell = cells[x + y * SECTOR_SIZE]!;
      if ((cell & FLOW_PATHABLE_MASK) === 0) {
        continue;
      }

      const [dx, dy] = FLOW_VECTORS[cell & FLOW_DIR_MASK] ?? [0, 0];
      const cx = originX + x * CELL_SIZE + CELL_SIZE / 2;
      const cy = originY + y * CELL_SIZE + CELL_SIZE / 2;

      // Cells with line of sight to the target get the brighter stroke.
      ctx.strokeStyle = (cell & FLOW_LOS_MASK) !== 0 ? COLORS.flowStrong : COLORS.flow;
      ctx.beginPath();
      ctx.moveTo(cx - dx * 6, cy - dy * 6);
      ctx.lineTo(cx + dx * 8, cy + dy * 8);
      ctx.stroke();
    }
  }
}

function collectTerrainCells(
  terrain: Uint8Array,
  walls: Uint8Array,
  cols: number,
): { paths: Map<TerrainId, Path2D>; cells: { id: TerrainId; x: number; y: number }[] } {
  const paths = new Map<TerrainId, Path2D>();
  const cells: { id: TerrainId; x: number; y: number }[] = [];
  for (let i = 0; i < terrain.length; i++) {
    const cost = terrain[i]!;
    if (cost === COST_MIN || walls[i] === COST_IMPASSABLE) {
      continue;
    }
    const type = terrainByCost(cost);
    if (!type) {
      continue;
    }
    let path = paths.get(type.id);
    if (!path) {
      path = new Path2D();
      paths.set(type.id, path);
    }
    const x = (i % cols) * CELL_SIZE;
    const y = Math.floor(i / cols) * CELL_SIZE;
    path.rect(x, y, CELL_SIZE, CELL_SIZE);
    cells.push({ id: type.id, x, y });
  }
  return { paths, cells };
}

/** Painted terrain, one translucent path per terrain type. Cells under a wall are left to the wall. */
function drawTerrain(ctx: CanvasRenderingContext2D, world: World): void {
  const { paths, cells } = collectTerrainCells(world.getTerrain(), world.getStaticCost(), world.getCols());
  if (paths.size === 0) {
    return;
  }
  ctx.globalAlpha = TERRAIN_ALPHA;
  for (const [id, path] of paths) {
    ctx.fillStyle = TERRAIN_COLORS[id];
    ctx.fill(path);
  }
  ctx.globalAlpha = TERRAIN_ICON_ALPHA;
  for (const { id, x, y } of cells) {
    ctx.drawImage(terrainSprite(id), x, y, CELL_SIZE, CELL_SIZE);
  }
  ctx.globalAlpha = 1;
}

const TERRAIN_ICON_SIZE = 18;
const terrainSprites = new Map<string, HTMLCanvasElement>();
let spriteDpr = 0;

function terrainSprite(id: TerrainId): HTMLCanvasElement {
  if (devicePixelRatio !== spriteDpr) {
    terrainSprites.clear();
    spriteDpr = devicePixelRatio;
  }
  const key = `${id}@${devicePixelRatio}`;
  const cached = terrainSprites.get(key);
  if (cached) {
    return cached;
  }
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = Math.ceil(CELL_SIZE * devicePixelRatio);
  const spriteContext = sprite.getContext('2d')!;
  const iconPixels = TERRAIN_ICON_SIZE * devicePixelRatio;
  spriteContext.translate((sprite.width - iconPixels) / 2, (sprite.height - iconPixels) / 2);
  spriteContext.scale(iconPixels / 24, iconPixels / 24);
  spriteContext.strokeStyle = COLORS.bg;
  spriteContext.lineWidth = 2;
  spriteContext.lineCap = 'round';
  spriteContext.lineJoin = 'round';
  for (const d of TERRAIN_ICON_PATHS[id]) {
    spriteContext.stroke(new Path2D(d));
  }
  terrainSprites.set(key, sprite);
  return sprite;
}

function drawWalls(ctx: CanvasRenderingContext2D, world: World): void {
  const costs = world.getStaticCost();
  const cols = world.getCols();
  ctx.fillStyle = COLORS.obstacle;
  ctx.globalAlpha = 0.85;
  for (let i = 0; i < costs.length; i++) {
    if (costs[i] !== COST_IMPASSABLE) {
      continue;
    }
    const x = (i % cols) * CELL_SIZE;
    const y = Math.floor(i / cols) * CELL_SIZE;
    ctx.fillRect(x + 1, y + 1, CELL_SIZE - 2, CELL_SIZE - 2);
  }
  ctx.globalAlpha = 1;
}

function drawObstacles(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.fillStyle = COLORS.obstacleMoving;
  ctx.strokeStyle = COLORS.obstacleMoving;
  for (const o of world.getObstacles()) {
    if (o.patrol) {
      drawPatrol(ctx, o, o.patrol);
    } else {
      drawTramp(ctx, o);
    }
  }
  ctx.globalAlpha = 1;
}

function drawObstacleRing(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.globalAlpha = 0.2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, radius - 1, 0, Math.PI * 2);
  ctx.stroke();
}

function drawTramp(ctx: CanvasRenderingContext2D, tramp: MovingObstacle): void {
  const radius = tramp.size / 2;
  drawObstacleRing(ctx, tramp.x, tramp.y, radius);
  ctx.beginPath();
  ctx.arc(
    tramp.x + Math.cos(tramp.angle) * radius * 0.45,
    tramp.y + Math.sin(tramp.angle) * radius * 0.45,
    3.5,
    0,
    Math.PI * 2,
  );
  ctx.fill();
}

function drawPatrol(ctx: CanvasRenderingContext2D, patrol: MovingObstacle, route: PatrolRoute): void {
  const radius = patrol.size / 2;
  const reach = radius * 0.5;
  const head = radius * 0.3;
  drawObstacleRing(ctx, patrol.x, patrol.y, radius);
  ctx.save();
  ctx.translate(patrol.x, patrol.y);
  ctx.rotate(Math.atan2(route.by - route.ay, route.bx - route.ax));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-reach, 0);
  ctx.lineTo(reach, 0);
  ctx.moveTo(reach - head, -head);
  ctx.lineTo(reach, 0);
  ctx.lineTo(reach - head, head);
  ctx.moveTo(-reach + head, -head);
  ctx.lineTo(-reach, 0);
  ctx.lineTo(-reach + head, head);
  ctx.stroke();
  ctx.restore();
}

/** Routes of patrolling obstacles: thin dashed line between both endpoints. */
function drawPatrolRoutes(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.strokeStyle = COLORS.obstacleMoving;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 6]);

  for (const o of world.getObstacles()) {
    const route = o.patrol;
    if (!route) {
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(route.ax, route.ay);
    ctx.lineTo(route.bx, route.by);
    ctx.stroke();
  }

  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

function drawTarget(ctx: CanvasRenderingContext2D, world: World): void {
  const target = world.getTarget();
  if (!target) {
    return;
  }

  const cx = target.ne * CELL_SIZE + CELL_SIZE / 2;
  const cy = target.se * CELL_SIZE + CELL_SIZE / 2;
  const pulse = 6 + Math.sin(world.getElapsedMs() * 0.005) * 3;

  ctx.strokeStyle = COLORS.target;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 10 + pulse, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = COLORS.target;
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fill();
}

/** The cells each mob will pass through, traced along its route. */
function drawTraces(ctx: CanvasRenderingContext2D, scene: Scene): void {
  const { world } = scene;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);

  for (const mob of world.getMobs()) {
    if (mob.trace.length < 2) {
      continue;
    }
    ctx.strokeStyle = mobColor(scene, mob);
    ctx.beginPath();
    ctx.moveTo(mob.x, mob.y);
    for (let i = 1; i < mob.trace.length; i++) {
      const cell = mob.trace[i]!;
      ctx.lineTo(cell.ne * CELL_SIZE + CELL_SIZE / 2, cell.se * CELL_SIZE + CELL_SIZE / 2);
    }
    ctx.stroke();
  }

  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

function mobColor(scene: Scene, mob: Mob): string {
  return scene.kind === 'crowds' ? scene.colorOf(mob.group) : COLORS.mob;
}

function drawAnchors(ctx: CanvasRenderingContext2D, scene: Scene): void {
  const { world } = scene;
  ctx.lineWidth = 1;
  for (const mob of world.getMobs()) {
    const anchors = world.agentAnchors(mob);
    if (!anchors) {
      continue;
    }
    ctx.strokeStyle = mobColor(scene, mob);
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    if (anchors.target) {
      const { x, y } = anchors.target;
      ctx.moveTo(x - 3, y - 3);
      ctx.lineTo(x + 3, y + 3);
      ctx.moveTo(x + 3, y - 3);
      ctx.lineTo(x - 3, y + 3);
    }
    ctx.moveTo(anchors.home.x + 4, anchors.home.y);
    ctx.arc(anchors.home.x, anchors.home.y, 4, 0, Math.PI * 2);
    ctx.stroke();
    if (world.agentState(mob) === 'YIELDING') {
      ctx.strokeStyle = COLORS.yielding;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.moveTo(mob.x, mob.y);
      ctx.lineTo(anchors.home.x, anchors.home.y);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function drawGroups(ctx: CanvasRenderingContext2D, scene: CrowdScene): void {
  const selected = scene.getSelectedGroup();
  const center = (c: Waypoint) => [c.ne * CELL_SIZE + CELL_SIZE / 2, c.se * CELL_SIZE + CELL_SIZE / 2] as const;
  for (const group of scene.getGroups()) {
    const active = group.id === selected;
    const [sx, sy] = center(group.start);
    const [gx, gy] = center(group.goal);
    ctx.strokeStyle = group.color;
    ctx.fillStyle = group.color;
    ctx.globalAlpha = active ? 0.9 : 0.45;
    ctx.lineWidth = active ? 2 : 1.5;

    if (active) {
      ctx.setLineDash([2, 6]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(gx, gy);
      ctx.stroke();
    }
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(sx, sy, CELL_SIZE * 0.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(gx, gy, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(gx, gy, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(group.name, sx + CELL_SIZE * 0.9, sy - CELL_SIZE * 0.6);
  }
  ctx.globalAlpha = 1;
}

function drawMobs(ctx: CanvasRenderingContext2D, scene: Scene): void {
  const { world } = scene;
  for (const mob of world.getMobs()) {
    ctx.fillStyle = world.agentState(mob) === 'YIELDING' ? COLORS.yielding : mobColor(scene, mob);
    ctx.globalAlpha = mob.blocked ? 0.4 : 1;
    ctx.beginPath();
    ctx.arc(mob.x, mob.y, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Shape the mode would place at the cursor, tinted by placement validity. */
function drawPreview(ctx: CanvasRenderingContext2D, preview: Preview): void {
  const stroke = preview.valid ? (MODES.find(m => m.id === preview.mode)?.color ?? PREVIEW_OK) : PREVIEW_BAD;
  const fill = preview.valid ? PREVIEW_OK_FILL : PREVIEW_BAD_FILL;

  if (preview.eraseCandidate) {
    drawEraseHighlight(ctx, preview.eraseCandidate);
    return;
  }

  ctx.strokeStyle = stroke;
  ctx.fillStyle = fill;
  ctx.lineWidth = 2;

  const terrain = terrainOfMode(preview.mode);
  if (terrain) {
    // The cell in the terrain's own color, so the brush shows what it paints.
    const cx = Math.floor(preview.x / CELL_SIZE) * CELL_SIZE;
    const cy = Math.floor(preview.y / CELL_SIZE) * CELL_SIZE;
    if (preview.valid) {
      ctx.fillStyle = TERRAIN_COLORS[terrain];
      ctx.globalAlpha = TERRAIN_ALPHA;
    }
    ctx.fillRect(cx + 1, cy + 1, CELL_SIZE - 2, CELL_SIZE - 2);
    if (preview.valid) {
      ctx.globalAlpha = TERRAIN_ICON_ALPHA;
      ctx.drawImage(terrainSprite(terrain), cx, cy, CELL_SIZE, CELL_SIZE);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    ctx.strokeRect(cx + 1.5, cy + 1.5, CELL_SIZE - 3, CELL_SIZE - 3);
    return;
  }

  switch (preview.mode) {
    case 'target':
    case 'start':
      drawTargetPreview(ctx, preview.x, preview.y);
      break;
    case 'mob':
      drawMobPreview(ctx, preview.x, preview.y);
      break;
    case 'obstacle':
      drawWallPreview(ctx, preview.x, preview.y);
      break;
    case 'movingObstacle':
      drawObstaclePreview(ctx, preview.x, preview.y);
      break;
    case 'patrolObstacle':
      drawPatrolObstaclePreview(ctx, preview.x, preview.y, preview.patrolAnchor);
      break;
  }
}

/**
 * Patrol placement preview: the pending anchor with a dashed line to the
 * cursor plus the endpoint box there — green when the second click would
 * spawn, red otherwise. Without an anchor only the endpoint box shows.
 */
function drawPatrolObstaclePreview(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  anchor: { x: number; y: number } | null,
): void {
  if (anchor) {
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(anchor.x, anchor.y);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  drawObstaclePreview(ctx, x, y);
}

/** Target ring preview snapped to the cell under the cursor. */
function drawTargetPreview(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const cx = Math.floor(x / CELL_SIZE) * CELL_SIZE + CELL_SIZE / 2;
  const cy = Math.floor(y / CELL_SIZE) * CELL_SIZE + CELL_SIZE / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fill();
}

function drawMobPreview(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y, MOB_RADIUS, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, MOB_RADIUS - 3, 0, Math.PI * 2);
  ctx.fill();
}

function drawWallPreview(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const cx = Math.floor(x / CELL_SIZE) * CELL_SIZE;
  const cy = Math.floor(y / CELL_SIZE) * CELL_SIZE;
  ctx.fillRect(cx + 1, cy + 1, CELL_SIZE - 2, CELL_SIZE - 2);
  ctx.lineWidth = 1;
  ctx.strokeRect(cx + 1.5, cy + 1.5, CELL_SIZE - 3, CELL_SIZE - 3);
}

function drawObstaclePreview(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y, OBSTACLE_SIZE / 2 - 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/** Outline of the object right-click would remove, in red. */
function drawEraseHighlight(ctx: CanvasRenderingContext2D, candidate: Waypoint | MovingObstacle | Mob): void {
  ctx.strokeStyle = PREVIEW_BAD;
  ctx.lineWidth = 2;

  if ('ne' in candidate) {
    const cx = candidate.ne * CELL_SIZE;
    const cy = candidate.se * CELL_SIZE;
    ctx.strokeRect(cx + 1.5, cy + 1.5, CELL_SIZE - 3, CELL_SIZE - 3);
  } else if ('size' in candidate) {
    ctx.beginPath();
    ctx.arc(candidate.x, candidate.y, candidate.size / 2 + 1, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(candidate.x, candidate.y, MOB_RADIUS + 3, 0, Math.PI * 2);
    ctx.stroke();
  }
}
