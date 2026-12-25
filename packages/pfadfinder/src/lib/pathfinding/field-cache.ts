import type { CacheKey } from '../../shared/types.js';
import type { FlowField } from '../core/flow-field.js';
import type { IntegrationField } from '../core/integration-field.js';

export interface CacheEntry {
  readonly integrationField: IntegrationField;
  readonly flowField: FlowField;
  costFieldVersion: number;
}

/**
 * Cache for already computed integration and flow fields.
 * Keyed by a `CacheKey`; `makeCacheKey` builds portal-id + sector-id keys,
 * `Integrator` keys by the portal's cell range instead.
 * Cached fields have dynamic flags cleared (LOS, wavefront) —
 * these must be recomputed when a field is reused.
 *
 * The cache itself does no validation. Keys are only unique within one
 * cost field, so use one cache per cost field (as `Integrator` does) and
 * check `costFieldVersion` or `version` against the field before reuse.
 */
export class FieldCache {
  /** Target fields kept per cache, so a sector's memory stays bounded. */
  static readonly MAX_TARGETS = 4;

  private cache: Map<CacheKey, CacheEntry> = new Map();
  /** Fields towards a target cell by its index, least recently used first. */
  private targets: Map<number, CacheEntry> = new Map();
  /** Cost field version the cache contents belong to (set by the owner). */
  version = 0;

  add(key: CacheKey, entry: CacheEntry): void {
    this.cache.set(key, entry);
  }

  /** The fields towards a target cell, now the most recently used. */
  getTarget(cell: number): CacheEntry | undefined {
    const entry = this.targets.get(cell);
    if (entry) {
      this.targets.delete(cell);
      this.targets.set(cell, entry);
    }
    return entry;
  }

  /**
   * Keeps the fields towards a target cell, dropping the least recently used
   * beyond `MAX_TARGETS`. Returns the dropped entry, if any.
   */
  addTarget(cell: number, entry: CacheEntry): CacheEntry | undefined {
    // A replaced entry for the same cell counts as dropped; then the cache
    // is below its bound and drops nothing else.
    const replaced = this.targets.get(cell);
    let dropped = replaced === entry ? undefined : replaced;
    this.targets.delete(cell);
    if (this.targets.size >= FieldCache.MAX_TARGETS) {
      const [oldest, oldestEntry] = this.targets.entries().next().value!;
      this.targets.delete(oldest);
      dropped = oldestEntry;
    }
    this.targets.set(cell, entry);
    return dropped;
  }

  /** Drop the fields towards a target cell. Returns true when they were held. */
  evictTarget(cell: number): boolean {
    return this.targets.delete(cell);
  }

  evict(key: CacheKey): boolean {
    return this.cache.delete(key);
  }

  /** @deprecated Use `get()`. */
  isCached(key: CacheKey): boolean {
    return this.cache.has(key);
  }

  get(key: CacheKey): CacheEntry | undefined {
    return this.cache.get(key);
  }

  /** @deprecated Use `get()?.integrationField`. */
  getIntegrationField(key: CacheKey): IntegrationField | undefined {
    return this.cache.get(key)?.integrationField;
  }

  /** @deprecated Use `get()?.flowField`. */
  getFlowField(key: CacheKey): FlowField | undefined {
    return this.cache.get(key)?.flowField;
  }

  /** @deprecated Use `get()?.costFieldVersion`. */
  getCostFieldVersion(key: CacheKey): number | undefined {
    return this.cache.get(key)?.costFieldVersion;
  }

  /** @deprecated Set `costFieldVersion` on the entry from `get()`. */
  setCostFieldVersion(key: CacheKey, version: number): void {
    const entry = this.cache.get(key);
    if (entry) {
      entry.costFieldVersion = version;
    }
  }

  clear(): void {
    this.cache.clear();
    this.targets.clear();
  }

  /** Portal fields held; target fields are not counted. */
  get size(): number {
    return this.cache.size;
  }

  /** Target fields held (at most `MAX_TARGETS`). */
  get targetCount(): number {
    return this.targets.size;
  }

  /** The portal field entries held, by key. */
  portalEntries(): MapIterator<[CacheKey, CacheEntry]> {
    return this.cache.entries();
  }

  /** The target field entries held, by target cell. */
  targetEntries(): MapIterator<[number, CacheEntry]> {
    return this.targets.entries();
  }
}

/** @deprecated Without a replacement: any string or number works as a `CacheKey`. */
export function makeCacheKey(portalId: number, sectorId: number): CacheKey {
  return `${portalId}:${sectorId}`;
}
