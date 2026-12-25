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

export function stateCode(state: AgentState): number {
  return STATE_CODE[state];
}

type AgentValues = Float64Array<ArrayBuffer> | Int32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>;
type AgentField = {
  [K in keyof AgentStore]: AgentStore[K] extends AgentValues ? K : never;
}[keyof AgentStore];

/** Every per-agent array except `alive`, in the order of the snapshot; a missing one is a type error. */
const SAVED_FIELD_NAMES: Readonly<Record<Exclude<AgentField, 'alive'>, true>> = {
  ids: true,
  px: true,
  py: true,
  pvx: true,
  pvy: true,
  rad: true,
  speed: true,
  accel: true,
  grp: true,
  goalX: true,
  goalY: true,
  goalSet: true,
  stateCode: true,
  refX: true,
  refY: true,
  stall: true,
  tgtX: true,
  tgtY: true,
  tgtPending: true,
  homeXs: true,
  homeYs: true,
};
const SAVED_FIELDS = Object.keys(SAVED_FIELD_NAMES) as (keyof typeof SAVED_FIELD_NAMES)[];
const AGENT_FIELDS: readonly AgentField[] = [...SAVED_FIELDS, 'alive'];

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
  refX = new Float64Array(16);
  refY = new Float64Array(16);
  stall = new Float64Array(16);
  tgtX = new Float64Array(16);
  tgtY = new Float64Array(16);
  tgtPending = new Uint8Array(16);
  homeXs = new Float64Array(16);
  homeYs = new Float64Array(16);

  private readonly indexById = new Map<AgentId, number>();
  private dead = 0;
  private nextId = 0;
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

  compact(): void {
    if (this.dead === 0) {
      return;
    }
    const kept: number[] = [];
    for (let i = 0; i < this.count; i++) {
      if (this.alive[i]) {
        kept.push(i);
      }
    }
    for (const field of AGENT_FIELDS) {
      const values = this[field];
      for (let i = 0; i < kept.length; i++) {
        values[i] = values[kept[i]!]!;
      }
    }
    this.count = kept.length;
    this.dead = 0;
    this.indexAgents();
  }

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
    for (const field of SAVED_FIELDS) {
      const values = this[field].subarray(0, n);
      if (values instanceof Uint8Array) {
        writer.byteArray(values);
      } else {
        writer.numbers(values);
      }
    }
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
    for (const field of SAVED_FIELDS) {
      const values = this[field];
      values.set(readExactly(values instanceof Uint8Array ? reader.byteArray() : reader.numbers(), n));
    }
    this.alive.fill(1, 0, n);
    this.indexAgents();
  }

  private indexAgents(): void {
    for (let i = 0; i < this.count; i++) {
      this.indexById.set(this.ids[i]!, i);
    }
  }

  private grow(capacity: number): void {
    for (const field of AGENT_FIELDS) {
      Object.assign(this, { [field]: grown(this[field], capacity) });
    }
  }
}

function grown(values: AgentValues, capacity: number): AgentValues {
  const ArrayType = values.constructor as new (length: number) => AgentValues;
  const larger = new ArrayType(capacity);
  larger.set(values);
  return larger;
}

function readExactly<T extends ArrayLike<number>>(values: T, length: number): T {
  if (values.length !== length) {
    throw new SnapshotError(`expected ${length} agent values in the snapshot, got ${values.length}`);
  }
  return values;
}
