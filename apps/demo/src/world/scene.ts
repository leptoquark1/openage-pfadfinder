import type { Waypoint } from '@leptoquark1/openage-pfadfinder';
import { type SharedCrowdScene, type SharedScene, sharedCrowdScene } from './share.js';
import { CELL_SIZE, type Mob, World } from './world.js';

export interface GroupConfig {
  readonly name: string;
  readonly color: string;
  readonly start: Waypoint;
  readonly goal: Waypoint;
  readonly count: number;
  readonly speed: number;
  readonly speedVariance: number;
  readonly delay: number;
}

export interface CrowdGroup extends GroupConfig {
  readonly id: number;
  readonly total: number;
  readonly arrived: number;
  readonly stuck: number;
  readonly finishedAt: number | null;
  readonly released: boolean;
}

export type ScenePhase = 'setup' | 'running' | 'paused' | 'ended';
export type EndReason = 'arrived' | 'stuck';

export const SCENE_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;

export const GROUP_RANGES = {
  count: { min: 1, max: 120, step: 1 },
  speed: { min: 0.5, max: 6, step: 0.1 },
  speedVariance: { min: 0, max: 0.5, step: 0.05 },
  delay: { min: 0, max: 30, step: 0.5 },
} as const satisfies Partial<Record<keyof GroupConfig, { min: number; max: number; step: number }>>;

export const GROUP_COLORS = ['#4FD1C5', '#F5A623', '#F472B6', '#A78BFA', '#60A5FA', '#A3E635'] as const;

export type SceneTemplate = 'crossing' | 'parking';

const PARKING_CROSSERS = 8;
const PARKING_CROSSING_DELAY = 8;

const MEDIUM_GROUP = 30;
const CORNER_INSET = 2;
const STUCK_GRACE = 2;
export const RESTART_DEBOUNCE_MS = 300;
const CELL_SLOTS: readonly [number, number][] = [
  [-8, -8],
  [8, -8],
  [-8, 8],
  [8, 8],
];

const NEIGHBOR_OFFSETS: readonly [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

interface GroupState {
  readonly id: number;
  config: GroupConfig;
  released: boolean;
  finishedAt: number | null;
}

export class CrowdScene extends World {
  private groups: GroupState[] = [];
  private nextGroupId = 0;
  private selected = -1;
  private phase: ScenePhase = 'setup';
  private endReason: EndReason | null = null;
  private simTime = 0;
  private speed = 1;
  private stuckSince: number | null = null;
  private nowMs = 0;
  private restartAt: number | null = null;
  private pendingImport: SharedCrowdScene | null = null;
  private defaultFingerprint: string | null = null;

  getGroups(): readonly CrowdGroup[] {
    return this.groups.map(g => {
      let total = 0;
      let arrived = 0;
      let stuck = 0;
      for (const mob of this.mobs) {
        if (mob.group !== g.id) {
          continue;
        }
        total++;
        const state = this.agentState(mob);
        if (this.hasArrived(mob)) {
          arrived++;
        } else if (state === 'STUCK' || state === 'UNREACHABLE') {
          stuck++;
        }
      }
      return { ...g.config, id: g.id, total, arrived, stuck, finishedAt: g.finishedAt, released: g.released };
    });
  }

  colorOf(group: number): string {
    return this.groups.find(g => g.id === group)?.config.color ?? GROUP_COLORS[0];
  }

  getSelectedGroup(): number {
    return this.selected;
  }

  selectGroup(id: number): void {
    if (this.groups.some(g => g.id === id)) {
      this.selected = id;
    }
  }

  addGroup(): number {
    const midSe = Math.floor(this.viewRows / 2);
    const id = this.createGroup({
      name: `Group ${this.nextGroupId + 1}`,
      color: GROUP_COLORS[this.groups.length % GROUP_COLORS.length]!,
      start: this.freeNear({ ne: CORNER_INSET, se: midSe }),
      goal: this.freeNear({ ne: Math.max(0, this.viewCols - 1 - CORNER_INSET), se: midSe }),
      count: 20,
      speed: 3,
      speedVariance: 0.15,
      delay: 0,
    });
    this.selected = id;
    this.afterPlacementEdit();
    return id;
  }

  removeGroup(id: number): void {
    this.groups = this.groups.filter(g => g.id !== id);
    this.dropMobs(m => m.group === id);
    if (this.selected === id) {
      this.selected = this.groups[0]?.id ?? -1;
    }
    if (this.phase === 'setup') {
      this.placeMobs();
    }
  }

  updateGroup(id: number, patch: Partial<GroupConfig>): void {
    const group = this.groups.find(g => g.id === id);
    if (!group) {
      return;
    }
    const prev = group.config;
    group.config = clampGroup({ ...group.config, ...patch });
    if (placementKey(prev) !== placementKey(group.config)) {
      this.afterPlacementEdit();
      return;
    }
    if (group.released && (prev.goal.ne !== group.config.goal.ne || prev.goal.se !== group.config.goal.se)) {
      this.resendGroup(group);
    }
  }

  setStartAt(px: number, py: number): boolean {
    const cell = this.cellAt(px, py);
    if (!cell || this.cellBlocked(cell.ne, cell.se) || this.selected < 0) {
      return false;
    }
    this.updateGroup(this.selected, { start: cell });
    return true;
  }

  override setTargetAt(px: number, py: number): boolean {
    const cell = this.cellAt(px, py);
    if (!cell || this.cellBlocked(cell.ne, cell.se) || this.selected < 0) {
      return false;
    }
    this.updateGroup(this.selected, { goal: cell });
    return true;
  }

  override canPlaceTarget(px: number, py: number): boolean {
    const cell = this.cellAt(px, py);
    return cell !== null && !this.cellBlocked(cell.ne, cell.se) && this.selected >= 0;
  }

  override canPlaceMob(_px: number, _py: number): boolean {
    return false;
  }

  override addMob(_px: number, _py: number): void {}

  override removeMob(_px: number, _py: number): void {}

  override mobAt(_px: number, _py: number): Mob | null {
    return null;
  }

  override isCustomized(): boolean {
    return this.viewCols > 0 && this.fingerprint() !== this.defaultFingerprint;
  }

  private fingerprint(): string {
    const { settings, map, obstacles, groups } = this.exportScene();
    const cells = map.flatMap((row, se) =>
      [...row].flatMap((char, ne) => (char === '.' ? [] : [`${ne},${se},${char}`])),
    );
    return JSON.stringify([settings, cells, obstacles.map(obstacle => obstacle.patrol ?? null), groups]);
  }

  override exportScene(): SharedCrowdScene {
    return sharedCrowdScene(
      this.getCrowdSettings(),
      this.exportLayout(),
      this.groups.map(group => group.config),
    );
  }

  override importScene(shared: SharedScene): void {
    if (shared.scene !== 'crowds') {
      throw new Error('The Crowds scene only loads shared Crowds scenes.');
    }
    this.setCrowdSettings(shared.settings);
    if (this.viewCols === 0) {
      this.pendingImport = shared;
      return;
    }
    this.importLayout(shared);
    this.groups = [];
    this.nextGroupId = 0;
    for (const config of shared.groups) {
      this.createGroup({ ...config, start: this.clampToView(config.start), goal: this.clampToView(config.goal) });
    }
    this.selected = this.groups[0]?.id ?? -1;
    this.toSetup();
  }

  applyTemplate(name: SceneTemplate): void {
    this.groups = [];
    this.nextGroupId = 0;
    if (name === 'parking') {
      this.createParkingGroups();
    } else {
      this.createCrossingGroups();
    }
    this.selected = this.groups[0]!.id;
    this.toSetup();
  }

  private createCrossingGroups(): void {
    const right = Math.max(0, this.viewCols - 1 - CORNER_INSET);
    const bottom = Math.max(0, this.viewRows - 1 - CORNER_INSET);
    const corners: Waypoint[] = [
      { ne: CORNER_INSET, se: CORNER_INSET },
      { ne: right, se: CORNER_INSET },
      { ne: right, se: bottom },
      { ne: CORNER_INSET, se: bottom },
    ];
    const names = ['North-west', 'North-east', 'South-east', 'South-west'];
    corners.forEach((corner, k) => {
      this.createGroup({
        name: names[k]!,
        color: GROUP_COLORS[k]!,
        start: this.freeNear(corner),
        goal: this.freeNear(corners[(k + 2) % 4]!),
        count: Math.round(MEDIUM_GROUP * (0.8 + Math.random() * 0.4)),
        speed: 3,
        speedVariance: 0.15,
        delay: 0,
      });
    });
  }

  private createParkingGroups(): void {
    const middleNe = Math.floor(this.viewCols / 2);
    const middleSe = Math.floor(this.viewRows / 2);
    const bottom = Math.max(0, this.viewRows - 1 - CORNER_INSET);
    this.createGroup({
      name: 'Parked',
      color: GROUP_COLORS[0],
      start: this.freeNear({ ne: CORNER_INSET, se: middleSe }),
      goal: this.freeNear({ ne: middleNe, se: middleSe }),
      count: MEDIUM_GROUP,
      speed: 3,
      speedVariance: 0.15,
      delay: 0,
    });
    this.createGroup({
      name: 'Crossing',
      color: GROUP_COLORS[1],
      start: this.freeNear({ ne: middleNe, se: CORNER_INSET }),
      goal: this.freeNear({ ne: middleNe, se: bottom }),
      count: PARKING_CROSSERS,
      speed: 3,
      speedVariance: 0.15,
      delay: PARKING_CROSSING_DELAY,
    });
  }

  getPhase(): ScenePhase {
    return this.phase;
  }

  getEndReason(): EndReason | null {
    return this.endReason;
  }

  getSimTime(): number {
    return this.simTime;
  }

  getSpeed(): number {
    return this.speed;
  }

  setSpeed(speed: number): void {
    this.speed = Math.min(8, Math.max(0.1, speed));
  }

  start(): void {
    if (this.phase !== 'setup' || this.mobs.length === 0) {
      return;
    }
    this.phase = 'running';
    this.releaseDue();
  }

  pause(): void {
    if (this.phase === 'running') {
      this.phase = 'paused';
    }
  }

  resume(): void {
    if (this.phase === 'paused') {
      this.phase = 'running';
    }
  }

  restart(): void {
    this.toSetup();
    this.start();
  }

  toSetup(): void {
    this.restartAt = null;
    this.phase = 'setup';
    this.endReason = null;
    this.simTime = 0;
    this.stuckSince = null;
    for (const group of this.groups) {
      group.released = false;
      group.finishedAt = null;
    }
    this.placeMobs();
  }

  statusText(): string {
    const groups = this.getGroups();
    const total = groups.reduce((n, g) => n + g.total, 0);
    const arrived = groups.reduce((n, g) => n + g.arrived, 0);
    const time = `${this.simTime.toFixed(1)} s`;
    switch (this.phase) {
      case 'setup':
        return total > 0 ? '' : 'Add a group to start';
      case 'running':
        return `Running ${time} · ${arrived}/${total} arrived`;
      case 'paused':
        return `Paused at ${time} · ${arrived}/${total} arrived`;
      case 'ended':
        return this.endReason === 'arrived'
          ? `All groups arrived in ${time}`
          : `Stopped at ${time}: ${total - arrived} mobs stuck`;
    }
  }

  override step(dtMs: number, nowMs: number): void {
    this.nowMs = nowMs;
    if (this.restartAt !== null && nowMs >= this.restartAt) {
      this.restart();
    }
    this.paused = this.phase !== 'running';
    this.timeScale = this.speed;
    super.step(dtMs, nowMs);
    if (this.phase !== 'running') {
      return;
    }
    this.simTime += (Math.min(dtMs, 50) / 1000) * this.speed;
    this.releaseDue();
    this.checkEnd();
  }

  override resize(viewCols: number, viewRows: number): void {
    const first = this.viewCols === 0;
    super.resize(viewCols, viewRows);
    if (this.pendingImport) {
      const shared = this.pendingImport;
      this.pendingImport = null;
      this.importScene(shared);
      return;
    }
    if (first || this.groups.length === 0) {
      this.applyTemplate('crossing');
      this.defaultFingerprint = this.fingerprint();
      return;
    }
    const untouched = this.fingerprint() === this.defaultFingerprint;
    for (const group of this.groups) {
      this.clampGroupEndpointsToView(group);
    }
    if (this.phase === 'setup') {
      this.placeMobs();
    }
    if (untouched) {
      this.defaultFingerprint = this.fingerprint();
    }
  }

  private clampGroupEndpointsToView(group: GroupState): void {
    const prevGoal = group.config.goal;
    group.config = {
      ...group.config,
      start: this.clampToView(group.config.start),
      goal: this.clampToView(group.config.goal),
    };
    if (group.released && (prevGoal.ne !== group.config.goal.ne || prevGoal.se !== group.config.goal.se)) {
      this.resendGroup(group);
    }
  }

  override reset(): void {
    super.reset();
    this.applyTemplate('crossing');
    this.defaultFingerprint = this.fingerprint();
  }

  protected override goalFor(mob: Mob): Waypoint | null {
    const group = this.groups.find(g => g.id === mob.group);
    return group?.released ? group.config.goal : null;
  }

  protected override onArrived(_mob: Mob): void {}

  private createGroup(config: GroupConfig): number {
    const id = this.nextGroupId++;
    this.groups.push({ id, config: clampGroup(config), released: false, finishedAt: null });
    return id;
  }

  private afterPlacementEdit(): void {
    if (this.phase === 'setup') {
      this.placeMobs();
      return;
    }
    this.restartAt = this.nowMs + RESTART_DEBOUNCE_MS;
  }

  private placeMobs(): void {
    this.dropMobs(() => true);
    const taken = new Set<number>();
    for (const group of this.groups) {
      this.placeGroupMobs(group, taken);
    }
  }

  private placeGroupMobs(group: GroupState, taken: Set<number>): void {
    const cells = this.spawnCells(group.config.start, Math.ceil(group.config.count / CELL_SLOTS.length), taken);
    let placed = 0;
    for (const cell of cells) {
      for (const [dx, dy] of CELL_SLOTS) {
        if (placed >= group.config.count) {
          return;
        }
        const x = cell.ne * CELL_SIZE + CELL_SIZE / 2 + dx;
        const y = cell.se * CELL_SIZE + CELL_SIZE / 2 + dy;
        this.spawnMob(x, y, this.mobSpeed(group.config), group.id);
        placed++;
      }
    }
  }

  private spawnCells(start: Waypoint, count: number, taken: Set<number>): Waypoint[] {
    const cols = this.getCols();
    const cells: Waypoint[] = [];
    const seen = new Set<number>([start.ne + start.se * cols]);
    const queue: Waypoint[] = [start];
    while (queue.length > 0 && cells.length < count) {
      const cell = queue.shift()!;
      const key = cell.ne + cell.se * cols;
      if (!this.cellBlocked(cell.ne, cell.se) && !taken.has(key) && this.inView(cell)) {
        cells.push(cell);
        taken.add(key);
      }
      this.enqueueNeighbors(cell, cols, seen, queue);
    }
    return cells;
  }

  private enqueueNeighbors(cell: Waypoint, cols: number, seen: Set<number>, queue: Waypoint[]): void {
    for (const [dNe, dSe] of NEIGHBOR_OFFSETS) {
      const next = { ne: cell.ne + dNe, se: cell.se + dSe };
      const nextKey = next.ne + next.se * cols;
      if (this.inView(next) && !seen.has(nextKey)) {
        seen.add(nextKey);
        queue.push(next);
      }
    }
  }

  private inView(cell: Waypoint): boolean {
    return cell.ne >= 0 && cell.se >= 0 && cell.ne < this.viewCols && cell.se < this.viewRows;
  }

  private clampToView(cell: Waypoint): Waypoint {
    return this.freeNear({ ne: Math.min(cell.ne, this.viewCols - 1), se: Math.min(cell.se, this.viewRows - 1) });
  }

  private freeNear(cell: Waypoint): Waypoint {
    return this.nearestFreeCell(cell) ?? cell;
  }

  private mobSpeed(config: GroupConfig): number {
    const factor = 1 + config.speedVariance * (Math.random() * 2 - 1);
    return config.speed * factor * CELL_SIZE;
  }

  private releaseDue(): void {
    let released = false;
    for (const group of this.groups) {
      if (!group.released && this.simTime >= group.config.delay) {
        group.released = true;
        this.resendGroup(group);
        released = true;
      }
    }
    if (released) {
      this.goalsChanged();
    }
  }

  private resendGroup(group: GroupState): void {
    for (const mob of this.mobs) {
      if (mob.group === group.id) {
        this.sendToTarget(mob);
      }
    }
    this.goalsChanged();
  }

  private checkEnd(): void {
    let open = 0;
    let stuck = 0;
    for (const group of this.groups) {
      const tally = this.tallyGroup(group);
      open += tally.open;
      stuck += tally.stuck;
      if (group.finishedAt === null && tally.total > 0 && tally.arrived === tally.total) {
        group.finishedAt = this.simTime;
      }
    }
    if (this.mobs.length === 0) {
      return;
    }
    if (open === 0) {
      this.end('arrived');
      return;
    }
    this.updateStuckGrace(open, stuck);
  }

  private tallyGroup(group: GroupState): { total: number; arrived: number; open: number; stuck: number } {
    let total = 0;
    let arrived = 0;
    let open = 0;
    let stuck = 0;
    for (const mob of this.mobs) {
      if (mob.group !== group.id) {
        continue;
      }
      total++;
      if (this.hasArrived(mob)) {
        arrived++;
      } else {
        open++;
        const state = this.agentState(mob);
        if (group.released && (state === 'STUCK' || state === 'UNREACHABLE')) {
          stuck++;
        }
      }
    }
    return { total, arrived, open, stuck };
  }

  private updateStuckGrace(open: number, stuck: number): void {
    if (stuck !== open) {
      this.stuckSince = null;
      return;
    }
    this.stuckSince ??= this.simTime;
    if (this.simTime - this.stuckSince >= STUCK_GRACE) {
      this.end('stuck');
    }
  }

  private end(reason: EndReason): void {
    this.phase = 'ended';
    this.endReason = reason;
  }
}

function placementKey(config: GroupConfig): string {
  const { count, start, speed, speedVariance, delay } = config;
  return JSON.stringify([count, start.ne, start.se, speed, speedVariance, delay]);
}

function clampGroup(config: GroupConfig): GroupConfig {
  const clamp = (key: keyof typeof GROUP_RANGES, value: number) => {
    const { min, max } = GROUP_RANGES[key];
    return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  };
  return {
    ...config,
    count: Math.round(clamp('count', config.count)),
    speed: clamp('speed', config.speed),
    speedVariance: clamp('speedVariance', config.speedVariance),
    delay: clamp('delay', config.delay),
  };
}
