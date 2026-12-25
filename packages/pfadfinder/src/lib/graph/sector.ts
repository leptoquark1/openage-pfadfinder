import { COST_IMPASSABLE, COST_MAX, COST_MIN } from '../../shared/constants.js';
import { tileToIndex, xyToIndex } from '../../shared/coordinates.js';
import {
  type PortalCosts,
  PortalDirection,
  type PortalId,
  type SectorId,
  type TileDelta,
  type Vector2s,
} from '../../shared/types.js';
import type { CostField } from '../core/cost-field.js';
import { IntegrationField } from '../core/integration-field.js';
import { COST_PER_CELL, makeExitTable, Portal, portalDistanceCost } from './portal.js';

/**
 * Sector — a square subdivision of a Grid.
 * Contains a CostField and a list of Portals connecting to neighboring sectors.
 * The position is the sector's (x, y) coordinate in the grid.
 */
export class Sector {
  private readonly id: SectorId;
  private readonly position: Vector2s;
  private readonly costField: CostField;
  private portals: Portal[] = [];
  /** Area of each cell (see `getAreas()`), for the cost field version below. */
  private areas: Uint16Array | Int32Array | null = null;
  private areasVersion = -1;

  constructor(id: SectorId, position: Vector2s, costField: CostField) {
    this.id = id;
    this.position = position;
    this.costField = costField;
  }

  getId(): SectorId {
    return this.id;
  }

  getPosition(): Vector2s {
    return this.position;
  }

  getCostField(): CostField {
    return this.costField;
  }

  /**
   * The sector's portals in edge order: top, left, bottom, right edge, and
   * along each edge by position. `addPortal()` keeps that order, so the list
   * depends only on which portals exist, not on when each was added. A grid
   * updated step by step therefore lists them exactly like one built from
   * scratch, and A*, which visits portals in list order, plans the same routes
   * on both.
   */
  getPortals(): Portal[] {
    return this.portals;
  }

  /** Add a portal at its place in edge order (see `getPortals()`). */
  addPortal(portal: Portal): void {
    const rank = this.edgeRank(portal);
    let at = this.portals.length;
    while (at > 0 && this.edgeRank(this.portals[at - 1]!) > rank) {
      at--;
    }
    this.portals.splice(at, 0, portal);
  }

  /**
   * Sort key of a portal of this sector: its edge (top, left, bottom, right),
   * then where it starts along that edge. This is the order `Grid.initPortals()`
   * adds portals in.
   */
  private edgeRank(portal: Portal): number {
    const northSouth = portal.getDirection() === PortalDirection.NORTH_SOUTH;
    // sector0 is the northern/western side, so its portal lies on the bottom/right edge
    const first = portal.getSector0() === this.id;
    const edge = northSouth ? (first ? 2 : 0) : first ? 3 : 1;
    const start = portal.getEntryStart(this.id);
    return edge * this.costField.getSize() + (northSouth ? start.ne : start.se);
  }

  /**
   * Remove a portal by identity. Returns true when it was held.
   * Used by `Grid.rebuildPortals()` during incremental portal updates.
   */
  removePortal(portal: Portal): boolean {
    const idx = this.portals.indexOf(portal);
    if (idx < 0) {
      return false;
    }
    this.portals.splice(idx, 1);
    return true;
  }

  /**
   * Find portals along the edge between this sector and a neighbor.
   * Scans the shared edge for contiguous passable cell ranges.
   *
   * `nextId` is either the first id to number new portals from, or an
   * allocator called once per new portal. A found range that one of the
   * `reuse` portals already spans returns that portal instead, without
   * taking an id — `Grid.rebuildPortals()` uses this to keep survivors.
   */
  findPortals(
    other: Sector,
    direction: PortalDirection,
    nextId: PortalId | (() => PortalId),
    reuse: readonly Portal[] = [],
  ): Portal[] {
    let firstId = typeof nextId === 'number' ? nextId : 0;
    const allocate = typeof nextId === 'number' ? () => firstId++ : nextId;
    const northSouth = direction === PortalDirection.NORTH_SOUTH;

    // this is north/west of other → scan the bottom/right edge of this and
    // the top/left edge of other.
    const edge = this.costField.getSize() - 1;
    return openBorderRanges(this.costField, other.getCostField(), northSouth).map(({ from, to }) => {
      const cellStart = northSouth ? { ne: from, se: edge } : { ne: edge, se: from };
      const cellEnd = northSouth ? { ne: to, se: edge } : { ne: edge, se: to };
      const previous = reuse.find(p => p.spans(this.id, other.getId(), direction, cellStart, cellEnd));
      return previous ?? new Portal(allocate(), this.id, other.getId(), direction, cellStart, cellEnd);
    });
  }

  /**
   * The area of each cell: 4-connected passable cells share an area (numbered
   * from 1), impassable cells have area 0. Two cells of this sector reach each
   * other inside it exactly when they lie in the same area.
   *
   * Labelled on first use and again after the cost field changed (by its
   * version); do not write to the returned array.
   */
  getAreas(): Uint16Array | Int32Array {
    const version = this.costField.getVersion();
    if (!this.areas || this.areasVersion !== version) {
      this.areas = labelAreas(this.costField.getCosts(), this.costField.getSize());
      this.areasVersion = version;
    }
    return this.areas;
  }

  /**
   * Connect mutually reachable portals within this sector: two portals are
   * exits of each other when their entry cells share an area (`getAreas()`),
   * i.e. are not split by walls. Their costs go into one table for the whole
   * sector, which every portal of the sector reads its exits from
   * (`Portal.getConnected()`): the distance between the entry centers
   * (`portalDistanceCost`), or for `'terrain'` the cost of the cells on the
   * cheapest way between them, both centers included.
   * Must be called after all sectors and portals are initialized.
   */
  connectExits(portalCosts: PortalCosts = 'distance'): void {
    const size = this.costField.getSize();
    const areas = this.getAreas();
    const portals = this.portals.slice();
    const count = portals.length;

    // The areas each portal's passable entry cells on this side lie in
    const portalAreas = portals.map(portal => {
      const entryStart = portal.getEntryStart(this.id);
      const entryEnd = portal.getEntryEnd(this.id);
      const found = new Set<number>();
      for (let y = entryStart.se; y <= entryEnd.se; y++) {
        for (let x = entryStart.ne; x <= entryEnd.ne; x++) {
          const area = areas[xyToIndex(x, y, size)]!;
          if (area !== 0) {
            found.add(area);
          }
        }
      }
      return found;
    });
    const centers = portals.map(portal => portal.getEntryCenter(this.id));

    const { maxCost, costsFrom } = portalCosts === 'terrain' ? this.terrainCosts() : this.distanceCosts();
    const table = makeExitTable(portals, maxCost);
    const { costs } = table;
    for (let i = 0; i < count; i++) {
      const id = portals[i]!.getId();
      const costTo = costsFrom(centers[i]!);
      for (let j = i + 1; j < count; j++) {
        if (portals[j]!.getId() !== id && sharesArea(portalAreas[i]!, portalAreas[j]!)) {
          // the cost is symmetric, and stored plus one (0 means no exit)
          const cost = costTo(centers[j]!) + 1;
          costs[i * count + j] = cost;
          costs[j * count + i] = cost;
        }
      }
      portals[i]!.setExitRow(this.id, table, i);
    }
  }

  private distanceCosts(): CenterCosts {
    const size = this.costField.getSize();
    return {
      // Entry centers lie inside the sector, so no cost exceeds its diagonal.
      maxCost: portalDistanceCost({ ne: 0, se: 0 }, { ne: size, se: size }),
      costsFrom: from => to => portalDistanceCost(from, to),
    };
  }

  private terrainCosts(): CenterCosts {
    const costField = this.costField;
    const size = costField.getSize();
    const integration = new IntegrationField(size);
    return {
      maxCost: size * size * COST_MAX * COST_PER_CELL,
      costsFrom: from => {
        integration.reset();
        integration.integrateCost(costField, from);
        const ownCost = Math.max(costField.getCost(from), COST_MIN);
        return to => (integration.getCost(tileToIndex(to, size)) + ownCost) * COST_PER_CELL;
      },
    };
  }
}

interface CenterCosts {
  readonly maxCost: number;
  readonly costsFrom: (from: TileDelta) => (to: TileDelta) => number;
}

function openBorderRanges(near: CostField, far: CostField, northSouth: boolean): { from: number; to: number }[] {
  const size = near.getSize();
  const ranges: { from: number; to: number }[] = [];
  let from = -1;
  for (let i = 0; i <= size; i++) {
    const open = i < size && isBorderOpenAt(i, near, far, northSouth);
    if (open && from < 0) {
      from = i;
    } else if (!open && from >= 0) {
      ranges.push({ from, to: i - 1 });
      from = -1;
    }
  }
  return ranges;
}

function isBorderOpenAt(i: number, near: CostField, far: CostField, northSouth: boolean): boolean {
  const edge = near.getSize() - 1;
  const nearCost = northSouth ? near.getCost(i, edge) : near.getCost(edge, i);
  const farCost = northSouth ? far.getCost(i, 0) : far.getCost(0, i);
  return nearCost !== COST_IMPASSABLE && farCost !== COST_IMPASSABLE;
}

function sharesArea(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  for (const area of a) {
    if (b.has(area)) {
      return true;
    }
  }
  return false;
}

/**
 * Label every passable cell with its area: breadth-first floods over
 * 4-connected passable cells, one per area, each cell queued once.
 */
function labelAreas(costCells: Uint8Array, size: number): Uint16Array | Int32Array {
  const cells = size * size;
  // An area has at least one cell, so the ids fit wherever the cell count does.
  const areas = cells <= 0xffff ? new Uint16Array(cells) : new Int32Array(cells);
  const queue = new Int32Array(cells);
  let areaCount = 0;

  for (let seed = 0; seed < cells; seed++) {
    if (areas[seed] !== 0 || costCells[seed] === COST_IMPASSABLE) {
      continue;
    }
    floodArea(seed, ++areaCount, areas, costCells, size, queue);
  }

  return areas;
}

function floodArea(
  seed: number,
  area: number,
  areas: Uint16Array | Int32Array,
  costCells: Uint8Array,
  size: number,
  queue: Int32Array,
): void {
  let tail = claimCell(seed, area, areas, costCells, queue, 0);
  for (let head = 0; head < tail; head++) {
    const idx = queue[head]!;
    const x = idx % size;
    if (idx >= size) {
      tail = claimCell(idx - size, area, areas, costCells, queue, tail);
    }
    if (x > 0) {
      tail = claimCell(idx - 1, area, areas, costCells, queue, tail);
    }
    if (idx + size < areas.length) {
      tail = claimCell(idx + size, area, areas, costCells, queue, tail);
    }
    if (x < size - 1) {
      tail = claimCell(idx + 1, area, areas, costCells, queue, tail);
    }
  }
}

function claimCell(
  idx: number,
  area: number,
  areas: Uint16Array | Int32Array,
  costCells: Uint8Array,
  queue: Int32Array,
  tail: number,
): number {
  if (areas[idx] !== 0 || costCells[idx] === COST_IMPASSABLE) {
    return tail;
  }
  areas[idx] = area;
  queue[tail] = idx;
  return tail + 1;
}
