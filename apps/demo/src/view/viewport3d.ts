import { MOUSE, PerspectiveCamera, TOUCH, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Preview } from '../components/PathfinderCanvas.js';
import { COLORS } from '../theme.js';
import type { World } from '../world/world.js';
import { HEIGHT_MAX } from '../world/elevation.js';
import { HEIGHT_SCALE, SLAB_DEPTH, type SceneOptions, WorldScene3d } from './scene3d.js';

const FIELD_OF_VIEW = 40;
const CAMERA_DIRECTION = new Vector3(0.35, 1.1, 1).normalize();
const FIT_MARGIN = 0.9;
const FIT_STEP = 1.05;

export class Viewport3d {
  private readonly renderer: WebGLRenderer;
  private readonly camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 2000);
  private readonly controls: OrbitControls;
  private readonly worldScene = new WorldScene3d();
  private width = 1;
  private height = 1;
  private fittedSize = '';

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(devicePixelRatio);
    this.renderer.setClearColor(COLORS.bg);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.05;
    this.controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.ROTATE, RIGHT: null };
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  setToolActive(active: boolean): void {
    this.controls.mouseButtons.LEFT = active ? null : MOUSE.ROTATE;
    this.controls.touches.ONE = active ? null : TOUCH.ROTATE;
  }

  render(world: World, options: SceneOptions, preview: Preview | null): void {
    this.worldScene.sync(world, options, preview);
    this.fitToWorld();
    this.controls.update();
    this.renderer.render(this.worldScene.scene, this.camera);
  }

  pick(sx: number, sy: number): { x: number; y: number } | null {
    return this.worldScene.pick((sx / this.width) * 2 - 1, 1 - (sy / this.height) * 2, this.camera);
  }

  dispose(): void {
    this.controls.dispose();
    this.worldScene.dispose();
    this.renderer.dispose();
  }

  private fitToWorld(): void {
    const cols = this.worldScene.getCols();
    const rows = this.worldScene.getRows();
    const size = `${cols}x${rows}`;
    if (size === this.fittedSize || cols === 0) {
      return;
    }
    this.fittedSize = size;
    const center = new Vector3(cols / 2, 0, rows / 2);
    const bounds = [0, cols].flatMap(x =>
      [0, rows].flatMap(z => [new Vector3(x, -SLAB_DEPTH, z), new Vector3(x, HEIGHT_MAX * HEIGHT_SCALE, z)]),
    );
    const visible = (point: Vector3) => {
      const ndc = point.clone().project(this.camera);
      return Math.abs(ndc.x) <= FIT_MARGIN && Math.abs(ndc.y) <= FIT_MARGIN;
    };
    this.controls.target.copy(center);
    for (let distance = Math.max(cols, rows) / 2; distance < Math.max(cols, rows) * 10; distance *= FIT_STEP) {
      this.camera.position.copy(center).addScaledVector(CAMERA_DIRECTION, distance);
      this.camera.lookAt(center);
      this.camera.updateMatrixWorld();
      if (bounds.every(visible)) {
        return;
      }
    }
  }
}
