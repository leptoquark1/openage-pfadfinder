import {
  COST_IMPASSABLE,
  COST_MIN,
  FLOW_DIR_MASK,
  FLOW_LOS_MASK,
  FLOW_PATHABLE_MASK,
} from '@leptoquark1/openage-pfadfinder';
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  type Camera,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  type Material,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  Raycaster,
  Scene,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import type { Preview } from '../components/PathfinderCanvas.js';
import { COLORS, MODES, PREVIEW_BAD, PREVIEW_OK, TERRAIN_COLORS } from '../theme.js';
import { BRUSH_RADIUS } from '../world/elevation.js';
import { CrowdScene } from '../world/scene.js';
import { terrainByCost } from '../world/terrain.js';
import { CELL_SIZE, MOB_RADIUS, OBSTACLE_SIZE, SECTOR_SIZE, type World } from '../world/world.js';
import { FLOW_VECTORS, mobColor } from './overlay.js';
import { cornerHeights } from './relief.js';

export const HEIGHT_SCALE = 1;
export const WALL_HEIGHT = 1;
export const SLAB_DEPTH = 1;

const LINE_LIFT = 0.03;
const TERRAIN_TINT = 0.6;
const SURFACE_LINE_PIECE = 0.5;
const OUTLINE_POINTS = 48;
const OBSTACLE_HEIGHT = 0.5;
const GRID_LINE_COLOR = '#11161A';
const SECTOR_LINE_COLOR = '#4A5662';

export interface SceneOptions {
  readonly showFlow: boolean;
  readonly showTraces: boolean;
}

interface Instance {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly scaleZ: number;
  readonly color: Color;
}

export class WorldScene3d {
  readonly scene = new Scene();
  private cols = 0;
  private rows = 0;
  private heightsVersion = -1;
  private corners: Float32Array = new Float32Array(0);
  private readonly terrain = new Mesh(
    new BufferGeometry(),
    new MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
  );
  private readonly slab = new Mesh(
    new BufferGeometry(),
    new MeshLambertMaterial({ color: COLORS.slab, side: DoubleSide }),
  );
  private readonly gridLines = new DynamicLines(this.scene, new LineBasicMaterial({ color: GRID_LINE_COLOR }));
  private readonly sectorLines = new DynamicLines(this.scene, new LineBasicMaterial({ color: SECTOR_LINE_COLOR }));
  private readonly flowLines = new DynamicLines(
    this.scene,
    new LineBasicMaterial({ color: COLORS.textPrimary, transparent: true, opacity: 0.25 }),
  );
  private readonly flowLinesStrong = new DynamicLines(
    this.scene,
    new LineBasicMaterial({ color: COLORS.textPrimary, transparent: true, opacity: 0.5 }),
  );
  private readonly traceLines = new DynamicLines(
    this.scene,
    new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.6 }),
  );
  private readonly previewLines = new DynamicLines(
    this.scene,
    new LineBasicMaterial({ depthTest: false, transparent: true }),
  );
  private readonly walls = new InstancePool(
    this.scene,
    new BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    new MeshLambertMaterial(),
  );
  private wallCells: number[] = [];
  private readonly obstacles = new InstancePool(
    this.scene,
    new CylinderGeometry(1, 1, 1, 24).translate(0, 0.5, 0),
    new MeshLambertMaterial({ transparent: true, opacity: 0.6 }),
  );
  private readonly rings = new InstancePool(
    this.scene,
    new TorusGeometry(1, 0.08, 8, 40).rotateX(Math.PI / 2),
    new MeshLambertMaterial(),
  );
  private readonly dots = new InstancePool(this.scene, new SphereGeometry(1, 16, 12), new MeshLambertMaterial());
  private readonly raycaster = new Raycaster();
  private readonly colors = new Map<string, Color>();

  constructor() {
    const sun = new DirectionalLight('#ffffff', 2.2);
    sun.position.set(-1, 2, -0.6);
    this.scene.add(new HemisphereLight('#c8d4e0', '#20262c', 1.4), sun, this.terrain, this.slab);
    this.previewLines.lines.renderOrder = 10;
  }

  getCols(): number {
    return this.cols;
  }

  getRows(): number {
    return this.rows;
  }

  surfaceHeight(x: number, y: number): number {
    const cx = Math.min(Math.max(x, 0), this.cols);
    const cy = Math.min(Math.max(y, 0), this.rows);
    const ne = Math.min(Math.floor(cx), this.cols - 1);
    const se = Math.min(Math.floor(cy), this.rows - 1);
    const fx = cx - ne;
    const fy = cy - se;
    const back = this.cornerHeight(ne, se);
    const right = this.cornerHeight(ne + 1, se);
    const left = this.cornerHeight(ne, se + 1);
    const front = this.cornerHeight(ne + 1, se + 1);
    const height =
      fx + fy <= 1
        ? back + (right - back) * fx + (left - back) * fy
        : front + (left - front) * (1 - fx) + (right - front) * (1 - fy);
    return height * HEIGHT_SCALE;
  }

  sync(world: World, options: SceneOptions, preview: Preview | null): void {
    const cols = world.getCols();
    const rows = world.getRows();
    if (cols !== this.cols || rows !== this.rows || world.getHeightsVersion() !== this.heightsVersion) {
      this.cols = cols;
      this.rows = rows;
      this.heightsVersion = world.getHeightsVersion();
      this.corners = cornerHeights(world.getHeights(), cols, rows);
      this.buildTerrain();
      this.buildSlab();
      this.buildGridLines();
    }
    this.colorTerrain(world);
    this.syncWalls(world);
    this.syncObjects(world);
    this.syncFlow(world, options.showFlow);
    this.syncTraces(world, options.showTraces);
    this.syncPreview(preview);
  }

  pick(ndcX: number, ndcY: number, camera: Camera): { x: number; y: number } | null {
    if (this.cols === 0 || this.rows === 0) {
      return null;
    }
    this.raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
    const [hit] = this.raycaster.intersectObjects([this.terrain, this.walls.mesh, this.slab], false);
    if (!hit) {
      return null;
    }
    const { x, z } = hit.point;
    const cell =
      hit.object === this.walls.mesh && hit.instanceId !== undefined
        ? this.wallCells[hit.instanceId]!
        : hit.object === this.terrain && hit.faceIndex != null
          ? Math.floor(hit.faceIndex / 2)
          : clampToRange(Math.floor(x), 0, this.cols - 1) + clampToRange(Math.floor(z), 0, this.rows - 1) * this.cols;
    const ne = cell % this.cols;
    const se = Math.floor(cell / this.cols);
    return { x: clampToRange(x, ne, ne + 0.999) * CELL_SIZE, y: clampToRange(z, se, se + 0.999) * CELL_SIZE };
  }

  dispose(): void {
    this.scene.traverse(object => {
      if (object instanceof Mesh || object instanceof LineSegments) {
        object.geometry.dispose();
        (object.material as Material).dispose();
      }
    });
  }

  private cornerHeight(cx: number, cy: number): number {
    return this.corners[cx + cy * (this.cols + 1)]!;
  }

  private corner(cx: number, cy: number): readonly [number, number, number] {
    return [cx, this.cornerHeight(cx, cy) * HEIGHT_SCALE, cy];
  }

  private surfacePoint(x: number, y: number, lift = LINE_LIFT): [number, number, number] {
    return [x, this.surfaceHeight(x, y) + lift, y];
  }

  private buildTerrain(): void {
    const positions = new Float32Array(this.cols * this.rows * 18);
    let offset = 0;
    for (let se = 0; se < this.rows; se++) {
      for (let ne = 0; ne < this.cols; ne++) {
        const back = this.corner(ne, se);
        const right = this.corner(ne + 1, se);
        const front = this.corner(ne + 1, se + 1);
        const left = this.corner(ne, se + 1);
        for (const point of [back, left, right, right, left, front]) {
          positions.set(point, offset);
          offset += 3;
        }
      }
    }
    const geometry = this.terrain.geometry;
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(positions.length), 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
  }

  private buildSlab(): void {
    const points: number[] = [];
    const bottom = -SLAB_DEPTH;
    const addWall = (ax: number, ay: number, bx: number, by: number) => {
      const top1 = this.corner(ax, ay);
      const top2 = this.corner(bx, by);
      points.push(...top1, ax, bottom, ay, ...top2, ...top2, ax, bottom, ay, bx, bottom, by);
    };
    for (let ne = 0; ne < this.cols; ne++) {
      addWall(ne, 0, ne + 1, 0);
      addWall(ne, this.rows, ne + 1, this.rows);
    }
    for (let se = 0; se < this.rows; se++) {
      addWall(0, se, 0, se + 1);
      addWall(this.cols, se, this.cols, se + 1);
    }
    const geometry = this.slab.geometry;
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
  }

  private buildGridLines(): void {
    const grid: number[] = [];
    const sectors: number[] = [];
    const lift = (point: readonly [number, number, number]) => [point[0], point[1] + LINE_LIFT, point[2]];
    for (let cy = 0; cy <= this.rows; cy++) {
      for (let cx = 0; cx < this.cols; cx++) {
        (cy % SECTOR_SIZE === 0 ? sectors : grid).push(...lift(this.corner(cx, cy)), ...lift(this.corner(cx + 1, cy)));
      }
    }
    for (let cx = 0; cx <= this.cols; cx++) {
      for (let cy = 0; cy < this.rows; cy++) {
        (cx % SECTOR_SIZE === 0 ? sectors : grid).push(...lift(this.corner(cx, cy)), ...lift(this.corner(cx, cy + 1)));
      }
    }
    this.gridLines.update(grid);
    this.sectorLines.update(sectors);
  }

  private colorTerrain(world: World): void {
    const terrain = world.getTerrain();
    const attribute = this.terrain.geometry.getAttribute('color') as BufferAttribute;
    const colors = attribute.array as Float32Array;
    for (let idx = 0; idx < this.cols * this.rows; idx++) {
      const ne = idx % this.cols;
      const se = (idx - ne) / this.cols;
      const color = this.color(this.cellColor(world, terrain[idx]!, ne, se));
      for (let vertex = 0; vertex < 6; vertex++) {
        colors[idx * 18 + vertex * 3] = color.r;
        colors[idx * 18 + vertex * 3 + 1] = color.g;
        colors[idx * 18 + vertex * 3 + 2] = color.b;
      }
    }
    attribute.needsUpdate = true;
  }

  private cellColor(world: World, terrainCost: number, ne: number, se: number): string {
    if (world.isCliffCell(ne, se)) {
      return COLORS.cliff;
    }
    const type = terrainCost === COST_MIN ? null : terrainByCost(terrainCost);
    return type ? `${COLORS.ground}>${TERRAIN_COLORS[type.id]}` : COLORS.ground;
  }

  private color(key: string): Color {
    let color = this.colors.get(key);
    if (!color) {
      const [base, tint] = key.split('>');
      color = new Color(base);
      if (tint) {
        color.lerp(new Color(tint), TERRAIN_TINT);
      }
      this.colors.set(key, color);
    }
    return color;
  }

  private syncWalls(world: World): void {
    const walls = world.getStaticCost();
    const instances: Instance[] = [];
    this.wallCells = [];
    for (let idx = 0; idx < walls.length; idx++) {
      if (walls[idx] !== COST_IMPASSABLE) {
        continue;
      }
      const ne = idx % this.cols;
      const se = (idx - ne) / this.cols;
      const heights = [
        this.cornerHeight(ne, se),
        this.cornerHeight(ne + 1, se),
        this.cornerHeight(ne, se + 1),
        this.cornerHeight(ne + 1, se + 1),
      ];
      const base = Math.min(...heights) * HEIGHT_SCALE;
      const top = Math.max(...heights) * HEIGHT_SCALE + WALL_HEIGHT;
      instances.push({
        x: ne + 0.5,
        y: base,
        z: se + 0.5,
        scaleX: 1,
        scaleY: top - base,
        scaleZ: 1,
        color: this.color(COLORS.obstacle),
      });
      this.wallCells.push(idx);
    }
    this.walls.update(instances);
  }

  private syncObjects(world: World): void {
    const rings: Instance[] = [];
    const dots: Instance[] = [];
    const obstacles: Instance[] = [];
    const sphere = (x: number, y: number, z: number, radius: number, color: string) =>
      ({ x, y, z, scaleX: radius, scaleY: radius, scaleZ: radius, color: this.color(color) }) as const;
    const ring = (x: number, y: number, radius: number, color: string) =>
      rings.push(sphere(x, this.surfaceHeight(x, y) + 0.05, y, radius, color));
    const dot = (x: number, y: number, radius: number, color: string) =>
      dots.push(sphere(x, this.surfaceHeight(x, y) + radius, y, radius, color));

    for (const o of world.getObstacles()) {
      const x = o.x / CELL_SIZE;
      const y = o.y / CELL_SIZE;
      const radius = o.size / 2 / CELL_SIZE;
      const ground = this.surfaceHeight(x, y);
      obstacles.push({
        x,
        y: ground,
        z: y,
        scaleX: radius,
        scaleY: OBSTACLE_HEIGHT,
        scaleZ: radius,
        color: this.color(COLORS.obstacleMoving),
      });
      if (!o.patrol) {
        const headingX = x + Math.cos(o.angle) * radius * 0.45;
        const headingY = y + Math.sin(o.angle) * radius * 0.45;
        dots.push(sphere(headingX, ground + OBSTACLE_HEIGHT, headingY, 3.5 / CELL_SIZE, COLORS.obstacleMoving));
      }
    }

    const target = world.getTarget();
    if (target) {
      const pulse = 6 + Math.sin(world.getElapsedMs() * 0.005) * 3;
      ring(target.ne + 0.5, target.se + 0.5, (10 + pulse) / CELL_SIZE, COLORS.target);
      dot(target.ne + 0.5, target.se + 0.5, 4 / CELL_SIZE, COLORS.target);
    }

    if (world instanceof CrowdScene) {
      for (const group of world.getGroups()) {
        ring(group.start.ne + 0.5, group.start.se + 0.5, 0.8, group.color);
        ring(group.goal.ne + 0.5, group.goal.se + 0.5, 12 / CELL_SIZE, group.color);
        dot(group.goal.ne + 0.5, group.goal.se + 0.5, 4 / CELL_SIZE, group.color);
      }
    }

    for (const mob of world.getMobs()) {
      const color = world.agentState(mob) === 'YIELDING' ? COLORS.yielding : mobColor(world, mob);
      const shown = mob.blocked ? `${COLORS.bg}>${color}` : color;
      dot(mob.x / CELL_SIZE, mob.y / CELL_SIZE, MOB_RADIUS / CELL_SIZE, shown);
    }

    this.rings.update(rings);
    this.dots.update(dots);
    this.obstacles.update(obstacles);
  }

  private syncFlow(world: World, showFlow: boolean): void {
    const weak: number[] = [];
    const strong: number[] = [];
    const grid = world.getGrid();
    const overlay = showFlow ? world.getFlowOverlay() : null;
    for (const sector of overlay && grid ? grid.getSectors() : []) {
      const cells = overlay!.get(sector.getId());
      if (!cells) {
        continue;
      }
      const position = sector.getPosition();
      for (let y = 0; y < SECTOR_SIZE; y++) {
        for (let x = 0; x < SECTOR_SIZE; x++) {
          const cell = cells[x + y * SECTOR_SIZE]!;
          if ((cell & FLOW_PATHABLE_MASK) === 0) {
            continue;
          }
          const [dx, dy] = FLOW_VECTORS[cell & FLOW_DIR_MASK] ?? [0, 0];
          const cx = position.x * SECTOR_SIZE + x + 0.5;
          const cy = position.y * SECTOR_SIZE + y + 0.5;
          ((cell & FLOW_LOS_MASK) !== 0 ? strong : weak).push(
            ...this.surfacePoint(cx - dx * 0.19, cy - dy * 0.19),
            ...this.surfacePoint(cx + dx * 0.25, cy + dy * 0.25),
          );
        }
      }
    }
    this.flowLines.update(weak);
    this.flowLinesStrong.update(strong);
  }

  private syncTraces(world: World, showTraces: boolean): void {
    const points: number[] = [];
    const colors: number[] = [];
    const addLine = (x1: number, y1: number, x2: number, y2: number, color: Color) => {
      const pieces = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / SURFACE_LINE_PIECE));
      for (let i = 0; i < pieces; i++) {
        points.push(
          ...this.surfacePoint(x1 + ((x2 - x1) * i) / pieces, y1 + ((y2 - y1) * i) / pieces),
          ...this.surfacePoint(x1 + ((x2 - x1) * (i + 1)) / pieces, y1 + ((y2 - y1) * (i + 1)) / pieces),
        );
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
      }
    };
    if (showTraces) {
      for (const o of world.getObstacles()) {
        if (o.patrol) {
          const { ax, ay, bx, by } = o.patrol;
          addLine(ax / CELL_SIZE, ay / CELL_SIZE, bx / CELL_SIZE, by / CELL_SIZE, this.color(COLORS.obstacleMoving));
        }
      }
      for (const mob of world.getMobs()) {
        const color = this.color(mobColor(world, mob));
        let fromX = mob.x / CELL_SIZE;
        let fromY = mob.y / CELL_SIZE;
        for (const cell of mob.trace.slice(1)) {
          addLine(fromX, fromY, cell.ne + 0.5, cell.se + 0.5, color);
          fromX = cell.ne + 0.5;
          fromY = cell.se + 0.5;
        }
      }
    }
    this.traceLines.update(points, colors);
  }

  private syncPreview(preview: Preview | null): void {
    const points: number[] = [];
    const loop = (outline: readonly (readonly [number, number, number])[]) => {
      outline.forEach((point, i) => {
        points.push(...point, ...outline[(i + 1) % outline.length]!);
      });
    };
    const circle = (x: number, y: number, radius: number) =>
      loop(
        Array.from({ length: OUTLINE_POINTS }, (_, i) => {
          const angle = (i / OUTLINE_POINTS) * Math.PI * 2;
          return this.surfacePoint(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
        }),
      );
    const tile = (ne: number, se: number) =>
      loop([
        this.surfacePoint(ne, se),
        this.surfacePoint(ne + 1, se),
        this.surfacePoint(ne + 1, se + 1),
        this.surfacePoint(ne, se + 1),
      ]);

    const material = this.previewLines.lines.material as LineBasicMaterial;
    const candidate = preview?.eraseCandidate;
    if (preview && candidate) {
      material.color.set(PREVIEW_BAD);
      if ('ne' in candidate) {
        tile(candidate.ne, candidate.se);
      } else {
        const radius = 'size' in candidate ? candidate.size / 2 + 1 : MOB_RADIUS + 3;
        circle(candidate.x / CELL_SIZE, candidate.y / CELL_SIZE, radius / CELL_SIZE);
      }
    } else if (preview) {
      material.color.set(preview.valid ? (MODES.find(m => m.id === preview.mode)?.color ?? PREVIEW_OK) : PREVIEW_BAD);
      const x = preview.x / CELL_SIZE;
      const y = preview.y / CELL_SIZE;
      switch (preview.mode) {
        case 'elevation':
          circle(x, y, BRUSH_RADIUS);
          break;
        case 'mob':
          circle(x, y, MOB_RADIUS / CELL_SIZE);
          break;
        case 'movingObstacle':
        case 'patrolObstacle':
          if (preview.patrolAnchor) {
            const ax = preview.patrolAnchor.x / CELL_SIZE;
            const ay = preview.patrolAnchor.y / CELL_SIZE;
            points.push(...this.surfacePoint(ax, ay), ...this.surfacePoint(x, y));
          }
          circle(x, y, OBSTACLE_SIZE / 2 / CELL_SIZE);
          break;
        default:
          tile(Math.floor(x), Math.floor(y));
      }
    }
    this.previewLines.update(points);
  }
}

class DynamicLines {
  readonly lines: LineSegments;
  private capacity = 0;

  constructor(scene: Scene, material: LineBasicMaterial) {
    this.lines = new LineSegments(new BufferGeometry(), material);
    this.lines.frustumCulled = false;
    scene.add(this.lines);
  }

  update(points: readonly number[], colors?: readonly number[]): void {
    const geometry = this.lines.geometry;
    if (points.length > this.capacity) {
      this.capacity = Math.max(points.length, this.capacity * 2);
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.capacity), 3));
      if (colors) {
        geometry.setAttribute('color', new BufferAttribute(new Float32Array(this.capacity), 3));
      }
    }
    if (this.capacity === 0) {
      geometry.setDrawRange(0, 0);
      return;
    }
    const position = geometry.getAttribute('position') as BufferAttribute;
    (position.array as Float32Array).set(points);
    position.needsUpdate = true;
    if (colors) {
      const color = geometry.getAttribute('color') as BufferAttribute;
      (color.array as Float32Array).set(colors);
      color.needsUpdate = true;
    }
    geometry.setDrawRange(0, points.length / 3);
  }
}

class InstancePool {
  mesh: InstancedMesh;
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly scale = new Vector3();
  private readonly rotation = new Quaternion();

  constructor(
    private readonly scene: Scene,
    private readonly geometry: BufferGeometry,
    private readonly material: MeshLambertMaterial,
  ) {
    this.mesh = this.createMesh(64);
  }

  update(instances: readonly Instance[]): void {
    if (instances.length > this.mesh.instanceMatrix.count) {
      this.scene.remove(this.mesh);
      this.mesh.dispose();
      this.mesh = this.createMesh(Math.max(instances.length, this.mesh.instanceMatrix.count * 2));
    }
    instances.forEach((instance, i) => {
      this.position.set(instance.x, instance.y, instance.z);
      this.scale.set(instance.scaleX, instance.scaleY, instance.scaleZ);
      this.mesh.setMatrixAt(i, this.matrix.compose(this.position, this.rotation, this.scale));
      this.mesh.setColorAt(i, instance.color);
    });
    this.mesh.count = instances.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
    this.mesh.computeBoundingSphere();
  }

  private createMesh(capacity: number): InstancedMesh {
    const mesh = new InstancedMesh(this.geometry, this.material, capacity);
    mesh.count = 0;
    this.scene.add(mesh);
    return mesh;
  }
}

function clampToRange(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
