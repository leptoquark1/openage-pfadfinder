import type { AgentView } from './context.js';
import { SnapshotError, type SnapshotReader, type SnapshotWriter } from './snapshot.js';
import { type AgentId, AgentState } from './types.js';

const STATES: readonly AgentState[] = [
  AgentState.IDLE,
  AgentState.MOVING,
  AgentState.ARRIVED,
  AgentState.UNREACHABLE,
  AgentState.STUCK,
  AgentState.YIELDING,
];
const STATE_CODE: Readonly<Record<AgentState, number>> = {
  IDLE: 0,
  MOVING: 1,
  ARRIVED: 2,
  UNREACHABLE: 3,
  STUCK: 4,
  YIELDING: 5,
};

/** Numeric code of a state, as stored in `AgentStore.stateCode`. */
export function stateCode(state: AgentState): number {
  return STATE_CODE[state];
}

/**
 * Agents as structure of arrays, densely packed in ascending id.
 *
 * Removing an agent only marks it; `compact()` closes the gaps, keeping the
 * order, so iteration by index is always iteration by id.
 */
export class AgentStore implements AgentView {
  count = 0;
  ids = new Float64Array(16);
  px = new Float64Array(16);
  py = new Float64Array(16);
  pvx = new Float64Array(16);
  pvy = new Float64Array(16);
  rad = new Float64Array(16);
  speed = new Float64Array(16);
  accel = new Float64Array(16);
  grp = new Float64Array(16);
  goalX = new Int32Array(16);
  goalY = new Int32Array(16);
  goalSet = new Uint8Array(16);
  stateCode = new Uint8Array(16);
  alive = new Uint8Array(16);
  /** Where the agent stood when it last made progress, and since when (seconds). */
  refX = new Float64Array(16);
  refY = new Float64Array(16);
  stall = new Float64Array(16);
  /** The point the agent heads for within its goal; the goal cell center unless an assigner chose another. */
  tgtX = new Float64Array(16);
  tgtY = new Float64Array(16);
  /** 1 while the target assigner has yet to choose the target. */
  tgtPending = new Uint8Array(16);
  /** Where the agent stood when it last turned `ARRIVED` or `IDLE`. */
  homeXs = new Float64Array(16);
  homeYs = new Float64Array(16);

  private readonly indexById = new Map<AgentId, number>();
  private dead = 0;
  private nextId = 0;
  /** Largest radius ever added. */
  maxRadius = 0;

  add(x: number, y: number, radius: number, maxSpeed: number, maxAccel: number, group: number): AgentId {
    if (this.count === this.ids.length) {
      this.grow(this.count * 2);
    }
    const i = this.count++;
    const id = this.nextId++;
    this.ids[i] = id;
    this.px[i] = x;
    this.py[i] = y;
    this.pvx[i] = 0;
    this.pvy[i] = 0;
    this.rad[i] = radius;
    this.speed[i] = maxSpeed;
    this.accel[i] = maxAccel;
    this.grp[i] = group;
    this.goalSet[i] = 0;
    this.stateCode[i] = STATE_CODE.IDLE;
    this.alive[i] = 1;
    this.refX[i] = x;
    this.refY[i] = y;
    this.stall[i] = 0;
    this.tgtX[i] = x;
    this.tgtY[i] = y;
    this.tgtPending[i] = 0;
    this.homeXs[i] = x;
    this.homeYs[i] = y;
    this.indexById.set(id, i);
    this.maxRadius = Math.max(this.maxRadius, radius);
    return id;
  }

  /** Mark an agent as removed; false if it did not exist. */
  remove(id: AgentId): boolean {
    const i = this.indexById.get(id);
    if (i === undefined) {
      return false;
    }
    this.indexById.delete(id);
    this.alive[i] = 0;
    this.dead++;
    return true;
  }

  /** Close the gaps of removed agents, keeping the id order. */
  compact(): void {
    if (this.dead === 0) {
      return;
    }
    let w = 0;
    for (let r = 0; r < this.count; r++) {
      if (!this.alive[r]) {
        continue;
      }
      if (w !== r) {
        this.ids[w] = this.ids[r]!;
        this.px[w] = this.px[r]!;
        this.py[w] = this.py[r]!;
        this.pvx[w] = this.pvx[r]!;
        this.pvy[w] = this.pvy[r]!;
        this.rad[w] = this.rad[r]!;
        this.speed[w] = this.speed[r]!;
        this.accel[w] = this.accel[r]!;
        this.grp[w] = this.grp[r]!;
        this.goalX[w] = this.goalX[r]!;
        this.goalY[w] = this.goalY[r]!;
        this.goalSet[w] = this.goalSet[r]!;
        this.stateCode[w] = this.stateCode[r]!;
        this.alive[w] = 1;
        this.refX[w] = this.refX[r]!;
        this.refY[w] = this.refY[r]!;
        this.stall[w] = this.stall[r]!;
        this.tgtX[w] = this.tgtX[r]!;
        this.tgtY[w] = this.tgtY[r]!;
        this.tgtPending[w] = this.tgtPending[r]!;
        this.homeXs[w] = this.homeXs[r]!;
        this.homeYs[w] = this.homeYs[r]!;
        this.indexById.set(this.ids[w]!, w);
      }
      w++;
    }
    this.count = w;
    this.dead = 0;
  }

  /** Remove everything. */
  clear(): void {
    this.count = 0;
    this.dead = 0;
    this.indexById.clear();
  }

  isAlive(i: number): boolean {
    return this.alive[i] === 1;
  }

  indexOf(id: AgentId): number {
    return this.indexById.get(id) ?? -1;
  }

  id(i: number): AgentId {
    return this.ids[i]!;
  }

  x(i: number): number {
    return this.px[i]!;
  }

  y(i: number): number {
    return this.py[i]!;
  }

  vx(i: number): number {
    return this.pvx[i]!;
  }

  vy(i: number): number {
    return this.pvy[i]!;
  }

  radius(i: number): number {
    return this.rad[i]!;
  }

  maxSpeed(i: number): number {
    return this.speed[i]!;
  }

  maxAccel(i: number): number {
    return this.accel[i]!;
  }

  group(i: number): number {
    return this.grp[i]!;
  }

  state(i: number): AgentState {
    return STATES[this.stateCode[i]!]!;
  }

  hasGoal(i: number): boolean {
    return this.goalSet[i] === 1;
  }

  goalNe(i: number): number {
    return this.goalX[i]!;
  }

  goalSe(i: number): number {
    return this.goalY[i]!;
  }

  targetX(i: number): number {
    return this.tgtX[i]!;
  }

  targetY(i: number): number {
    return this.tgtY[i]!;
  }

  targetPending(i: number): boolean {
    return this.tgtPending[i] === 1;
  }

  homeX(i: number): number {
    return this.homeXs[i]!;
  }

  homeY(i: number): number {
    return this.homeYs[i]!;
  }

  /** Make the agent's current position its home. */
  settle(i: number): void {
    this.homeXs[i] = this.px[i]!;
    this.homeYs[i] = this.py[i]!;
  }

  saveState(writer: SnapshotWriter): void {
    this.compact();
    const n = this.count;
    writer.number(n);
    writer.number(this.nextId);
    writer.number(this.maxRadius);
    for (const values of [this.ids, this.px, this.py, this.pvx, this.pvy, this.rad, this.speed, this.accel, this.grp]) {
      writer.numbers(values.subarray(0, n));
    }
    writer.numbers(this.goalX.subarray(0, n));
    writer.numbers(this.goalY.subarray(0, n));
    writer.byteArray(this.goalSet.subarray(0, n));
    writer.byteArray(this.stateCode.subarray(0, n));
    writer.numbers(this.refX.subarray(0, n));
    writer.numbers(this.refY.subarray(0, n));
    writer.numbers(this.stall.subarray(0, n));
    writer.numbers(this.tgtX.subarray(0, n));
    writer.numbers(this.tgtY.subarray(0, n));
    writer.byteArray(this.tgtPending.subarray(0, n));
    writer.numbers(this.homeXs.subarray(0, n));
    writer.numbers(this.homeYs.subarray(0, n));
  }

  loadState(reader: SnapshotReader): void {
    const n = reader.number();
    this.clear();
    if (n > this.ids.length) {
      this.grow(n);
    }
    this.count = n;
    this.nextId = reader.number();
    this.maxRadius = reader.number();
    for (const values of [this.ids, this.px, this.py, this.pvx, this.pvy, this.rad, this.speed, this.accel, this.grp]) {
      values.set(readExactly(reader.numbers(), n));
    }
    this.goalX.set(readExactly(reader.numbers(), n));
    this.goalY.set(readExactly(reader.numbers(), n));
    this.goalSet.set(readExactly(reader.byteArray(), n));
    this.stateCode.set(readExactly(reader.byteArray(), n));
    this.refX.set(readExactly(reader.numbers(), n));
    this.refY.set(readExactly(reader.numbers(), n));
    this.stall.set(readExactly(reader.numbers(), n));
    this.tgtX.set(readExactly(reader.numbers(), n));
    this.tgtY.set(readExactly(reader.numbers(), n));
    this.tgtPending.set(readExactly(reader.byteArray(), n));
    this.homeXs.set(readExactly(reader.numbers(), n));
    this.homeYs.set(readExactly(reader.numbers(), n));
    this.alive.fill(1, 0, n);
    for (let i = 0; i < n; i++) {
      this.indexById.set(this.ids[i]!, i);
    }
  }

  private grow(capacity: number): void {
    const f64 = (a: Float64Array) => {
      const b = new Float64Array(capacity);
      b.set(a);
      return b;
    };
    const i32 = (a: Int32Array) => {
      const b = new Int32Array(capacity);
      b.set(a);
      return b;
    };
    const u8 = (a: Uint8Array) => {
      const b = new Uint8Array(capacity);
      b.set(a);
      return b;
    };
    this.ids = f64(this.ids);
    this.px = f64(this.px);
    this.py = f64(this.py);
    this.pvx = f64(this.pvx);
    this.pvy = f64(this.pvy);
    this.rad = f64(this.rad);
    this.speed = f64(this.speed);
    this.accel = f64(this.accel);
    this.grp = f64(this.grp);
    this.goalX = i32(this.goalX);
    this.goalY = i32(this.goalY);
    this.goalSet = u8(this.goalSet);
    this.stateCode = u8(this.stateCode);
    this.alive = u8(this.alive);
    this.refX = f64(this.refX);
    this.refY = f64(this.refY);
    this.stall = f64(this.stall);
    this.tgtX = f64(this.tgtX);
    this.tgtY = f64(this.tgtY);
    this.tgtPending = u8(this.tgtPending);
    this.homeXs = f64(this.homeXs);
    this.homeYs = f64(this.homeYs);
  }
}

function readExactly<T extends ArrayLike<number>>(values: T, length: number): T {
  if (values.length !== length) {
    throw new SnapshotError(`expected ${length} agent values in the snapshot, got ${values.length}`);
  }
  return values;
}
