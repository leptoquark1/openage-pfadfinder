export const SNAPSHOT_FORMAT_VERSION = 2;
const SNAPSHOT_MAGIC = 0x43525744;

export class SnapshotWriter {
  private buffer = new ArrayBuffer(1024);
  private view = new DataView(this.buffer);
  private bytes = new Uint8Array(this.buffer);
  private length = 0;

  constructor() {
    this.number(SNAPSHOT_MAGIC);
    this.number(SNAPSHOT_FORMAT_VERSION);
  }

  number(value: number): void {
    this.reserve(8);
    this.view.setFloat64(this.length, value, true);
    this.length += 8;
  }

  boolean(value: boolean): void {
    this.number(value ? 1 : 0);
  }

  string(value: string): void {
    this.number(value.length);
    this.reserve(value.length * 2);
    for (let k = 0; k < value.length; k++) {
      this.view.setUint16(this.length, value.charCodeAt(k), true);
      this.length += 2;
    }
  }

  numbers(values: ArrayLike<number>): void {
    this.number(values.length);
    this.reserve(values.length * 8);
    for (let k = 0; k < values.length; k++) {
      this.view.setFloat64(this.length, values[k]!, true);
      this.length += 8;
    }
  }

  byteArray(values: Uint8Array): void {
    this.number(values.length);
    this.reserve(values.length);
    this.bytes.set(values, this.length);
    this.length += values.length;
  }

  finish(): Uint8Array {
    return this.bytes.slice(0, this.length);
  }

  private reserve(extra: number): void {
    if (this.length + extra <= this.buffer.byteLength) {
      return;
    }
    const grown = new ArrayBuffer(Math.max(this.buffer.byteLength * 2, this.length + extra));
    new Uint8Array(grown).set(this.bytes.subarray(0, this.length));
    this.buffer = grown;
    this.view = new DataView(grown);
    this.bytes = new Uint8Array(grown);
  }
}

export class SnapshotReader {
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  private offset = 0;

  constructor(snapshot: Uint8Array) {
    this.bytes = snapshot;
    this.view = new DataView(snapshot.buffer, snapshot.byteOffset, snapshot.byteLength);
    if (snapshot.byteLength < 16 || this.number() !== SNAPSHOT_MAGIC) {
      throw new SnapshotError('not a crowd snapshot');
    }
    const version = this.number();
    if (version !== SNAPSHOT_FORMAT_VERSION) {
      throw new SnapshotError(`snapshot format ${version} is not supported, expected ${SNAPSHOT_FORMAT_VERSION}`);
    }
  }

  number(): number {
    this.require(8);
    const value = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return value;
  }

  boolean(): boolean {
    return this.number() === 1;
  }

  string(): string {
    const length = this.count();
    this.require(length * 2);
    let value = '';
    for (let k = 0; k < length; k++) {
      value += String.fromCharCode(this.view.getUint16(this.offset, true));
      this.offset += 2;
    }
    return value;
  }

  numbers(): Float64Array {
    const length = this.count();
    this.require(length * 8);
    const values = new Float64Array(length);
    for (let k = 0; k < length; k++) {
      values[k] = this.view.getFloat64(this.offset, true);
      this.offset += 8;
    }
    return values;
  }

  byteArray(): Uint8Array {
    const length = this.count();
    this.require(length);
    const values = this.bytes.slice(this.offset, this.offset + length);
    this.offset += length;
    return values;
  }

  expect(what: string, actual: string | number, expected: string | number): void {
    if (actual !== expected) {
      throw new SnapshotError(`${what} differs from the snapshot: ${expected} in the snapshot, ${actual} here`);
    }
  }

  assertEnd(): void {
    if (this.offset !== this.bytes.byteLength) {
      throw new SnapshotError('snapshot has trailing data');
    }
  }

  private count(): number {
    const length = this.number();
    if (!Number.isSafeInteger(length) || length < 0) {
      throw new SnapshotError(`invalid length ${length} in the snapshot`);
    }
    return length;
  }

  private require(byteCount: number): void {
    if (this.offset + byteCount > this.bytes.byteLength) {
      throw new SnapshotError('snapshot is truncated');
    }
  }
}

export class SnapshotError extends Error {
  override readonly name = 'SnapshotError';
}

/**
 * What makes a component behave as it does: its class, its `options` and,
 * for a component built from forces, theirs. Scratch fields stay out.
 */
export function componentFingerprint(component: object | null | undefined): unknown {
  if (!component) {
    return null;
  }
  const { options, forces } = component as { readonly options?: unknown; readonly forces?: unknown };
  return {
    kind: component.constructor.name,
    options: options ?? null,
    ...(Array.isArray(forces) && { forces: forces.map(componentFingerprint) }),
  };
}
