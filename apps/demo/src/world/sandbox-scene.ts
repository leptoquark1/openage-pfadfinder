import { CELL_SIZE, cellCenter, clamp } from './geometry.js';
import { MOB_SPEED_MAX, MOB_SPEED_MIN } from './mob-motion.js';
import { type SharedMob, type SharedSandbox, type SharedScene, sharedSandbox } from './share.js';
import { World } from './world.js';

/** One target for all mobs, which the user places one by one. */
export class SandboxScene {
  readonly kind = 'sandbox';
  readonly world = new World();
  private pendingImport: SharedSandbox | null = null;

  step(dtMs: number, nowMs: number): void {
    this.world.step(dtMs, nowMs);
  }

  resize(viewCols: number, viewRows: number): void {
    this.world.resize(viewCols, viewRows);
    if (this.pendingImport) {
      const shared = this.pendingImport;
      this.pendingImport = null;
      this.importScene(shared);
    }
  }

  reset(): void {
    this.world.reset();
  }

  setTargetAt(px: number, py: number): boolean {
    return this.world.setTargetAt(px, py);
  }

  canPlaceTarget(px: number, py: number): boolean {
    return this.world.canPlaceTarget(px, py);
  }

  isCustomized(): boolean {
    return !this.world.isEmpty();
  }

  exportScene(): SharedSandbox {
    return sharedSandbox(
      this.world.hasCrowdHandling() ? 'crowdSandbox' : 'sandbox',
      this.world.exportLayout(),
      this.world.getTarget(),
      this.world
        .getMobs()
        .map(mob => ({ x: mob.spawnX / CELL_SIZE, y: mob.spawnY / CELL_SIZE, speed: mob.speed / CELL_SIZE })),
    );
  }

  importScene(shared: SharedScene): void {
    if (shared.scene === 'crowds') {
      throw new Error('The Sandbox only loads shared Sandbox scenes.');
    }
    this.world.setCrowdHandling(shared.scene === 'crowdSandbox');
    if (this.world.getCols() === 0) {
      this.pendingImport = shared;
      return;
    }
    const { target } = shared;
    this.world.importLayout(shared);
    this.world.dropMobs(() => true);
    this.world.setTarget(target && !this.world.cellBlocked(target) ? target : null);
    for (const mob of shared.mobs) {
      this.importMob(mob);
    }
  }

  private importMob({ x, y, speed }: SharedMob): void {
    const position = { x: x * CELL_SIZE, y: y * CELL_SIZE };
    const cell = this.world.cellAt(position.x, position.y);
    const spawn = cell && this.world.isInView(cell) ? this.world.nearestFreeCell(cell) : null;
    if (!spawn) {
      return;
    }
    const start = spawn === cell ? position : cellCenter(spawn);
    this.world.spawnMob(start.x, start.y, clamp(speed * CELL_SIZE, MOB_SPEED_MIN, MOB_SPEED_MAX), -1);
  }
}
