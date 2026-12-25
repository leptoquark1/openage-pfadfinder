import { hasFlag, setFlag } from '../../shared/bit-ops.js';
import {
  FLOW_DIR_MASK,
  FLOW_FLAGS_MASK,
  FLOW_INIT,
  FLOW_LOS_MASK,
  FLOW_PATHABLE_MASK,
  FLOW_TARGET_MASK,
  INTEGRATED_COST_UNREACHABLE,
} from '../../shared/constants.js';
import { xyToIndex } from '../../shared/coordinates.js';
import { FlowDir, PortalDirection, type SectorId } from '../../shared/types.js';
import type { Portal } from '../graph/portal.js';
import type { IntegrationField } from './integration-field.js';

const DIRS_IN_TIE_ORDER: readonly FlowDir[] = [
  FlowDir.NORTH,
  FlowDir.EAST,
  FlowDir.SOUTH,
  FlowDir.WEST,
  FlowDir.NORTH_EAST,
  FlowDir.SOUTH_EAST,
  FlowDir.SOUTH_WEST,
  FlowDir.NORTH_WEST,
];
const TIE_RANKS = DIRS_IN_TIE_ORDER.length;

/**
 * Flow field storing per-cell movement direction (4-bit) and flags (4-bit).
 * Built from an integration field — each cell points toward the neighbor
 * with the lowest integrated cost.
 *
 * Port of openage's FlowField class.
 */
export class FlowField {
  private readonly size: number;
  private readonly cells: Uint8Array;

  constructor(size: number) {
    this.size = size;
    this.cells = new Uint8Array(size * size).fill(FLOW_INIT);
  }

  /** @deprecated Use `build()`. */
  constructorFromIntegration(integrationField: IntegrationField) {
    this.build(integrationField);
  }

  getSize(): number {
    return this.size;
  }

  getCell(idx: number): number;
  getCell(x: number, y: number): number;
  getCell(a: number, b?: number): number {
    if (b !== undefined) {
      return this.cells[xyToIndex(a, b, this.size)]!;
    }
    return this.cells[a]!;
  }

  getCells(): Uint8Array {
    return this.cells;
  }

  getDir(idx: number): FlowDir {
    return this.cells[idx]! & FLOW_DIR_MASK;
  }

  /**
   * Build flow field from an integration field.
   * For each cell, find the neighbor (8-connected) with the lowest
   * integrated cost and set the flow direction toward it.
   */
  build(integrationField: IntegrationField): void {
    const integrateCosts = integrationField.getCosts();
    const integrateFlags = integrationField.getFlagsArray();

    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        const idx = xyToIndex(x, y, this.size);
        if (integrateCosts[idx] !== INTEGRATED_COST_UNREACHABLE) {
          this.buildReachableCell(integrateCosts, integrateFlags[idx]!, x, y);
        }
      }
    }
  }

  private buildReachableCell(integrateCosts: Uint16Array, integrateFlags: number, x: number, y: number): void {
    const idx = xyToIndex(x, y, this.size);
    // Transfer LOS/TARGET flags from integration field
    const cell = setFlag(this.cells[idx]!, (integrateFlags & FLOW_FLAGS_MASK) | FLOW_PATHABLE_MASK);
    if (hasFlag(cell, FLOW_TARGET_MASK)) {
      this.cells[idx] = cell;
      return;
    }
    const direction = this.directionToCheapestNeighbor(integrateCosts, x, y) ?? cell & FLOW_DIR_MASK;
    this.cells[idx] = (cell & ~FLOW_DIR_MASK) | direction;
  }

  private directionToCheapestNeighbor(integrateCosts: Uint16Array, x: number, y: number): FlowDir | undefined {
    const size = this.size;
    const idx = xyToIndex(x, y, size);

    const north = costInsideField(y > 0, integrateCosts, idx - size);
    const east = costInsideField(x < size - 1, integrateCosts, idx + 1);
    const south = costInsideField(y < size - 1, integrateCosts, idx + size);
    const west = costInsideField(x > 0, integrateCosts, idx - 1);

    const northEast = diagonalCostBetween(north, east, integrateCosts, idx - size + 1);
    const southEast = diagonalCostBetween(south, east, integrateCosts, idx + size + 1);
    const southWest = diagonalCostBetween(south, west, integrateCosts, idx + size - 1);
    const northWest = diagonalCostBetween(north, west, integrateCosts, idx - size - 1);

    const cheapestRankedCost = Math.min(
      north * TIE_RANKS,
      east * TIE_RANKS + 1,
      south * TIE_RANKS + 2,
      west * TIE_RANKS + 3,
      northEast * TIE_RANKS + 4,
      southEast * TIE_RANKS + 5,
      southWest * TIE_RANKS + 6,
      northWest * TIE_RANKS + 7,
    );
    return cheapestRankedCost < INTEGRATED_COST_UNREACHABLE * TIE_RANKS
      ? DIRS_IN_TIE_ORDER[cheapestRankedCost % TIE_RANKS]
      : undefined;
  }

  /**
   * Build flow field with portal direction overrides.
   * Portal cells get a fixed flow direction pointing toward the connected sector.
   */
  buildPortal(
    integrationField: IntegrationField,
    _other: IntegrationField,
    otherSectorId: SectorId,
    portal: Portal,
  ): void {
    const direction = portal.getDirection();
    const entryStart = portal.getEntryStart(otherSectorId);
    const exitStart = portal.getExitStart(otherSectorId);
    const exitEnd = portal.getExitEnd(otherSectorId);

    if (direction === PortalDirection.NORTH_SOUTH) {
      const otherIsNorth = entryStart.se > exitStart.se;
      const flowDir = otherIsNorth ? FlowDir.NORTH : FlowDir.SOUTH;
      const y = exitStart.se;
      for (let x = exitStart.ne; x <= exitEnd.ne; x++) {
        const idx = xyToIndex(x, y, this.size);
        this.cells[idx] = setFlag(this.cells[idx]!, FLOW_PATHABLE_MASK);
        this.cells[idx] = (this.cells[idx]! & ~FLOW_DIR_MASK) | flowDir;
      }
    } else if (direction === PortalDirection.EAST_WEST) {
      const otherIsEast = entryStart.ne < exitStart.ne;
      const flowDir = otherIsEast ? FlowDir.EAST : FlowDir.WEST;
      const x = exitStart.ne;
      for (let y = exitStart.se; y <= exitEnd.se; y++) {
        const idx = xyToIndex(x, y, this.size);
        this.cells[idx] = setFlag(this.cells[idx]!, FLOW_PATHABLE_MASK);
        this.cells[idx] = (this.cells[idx]! & ~FLOW_DIR_MASK) | flowDir;
      }
    }

    this.build(integrationField);
  }

  reset(): void {
    this.cells.fill(FLOW_INIT);
  }

  /**
   * Create a copy of this field.
   * Used for copy-on-read cache semantics.
   */
  clone(): FlowField {
    const copy = new FlowField(this.size);
    copy.cells.set(this.cells);
    return copy;
  }

  /** @deprecated Without a replacement: the library stores portal fields without these flags. */
  resetDynamicFlags(): void {
    const mask = 0xff & ~FLOW_LOS_MASK;
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = this.cells[i]! & mask;
    }
  }

  transferDynamicFlags(integrationField: IntegrationField): void {
    const integrateFlags = integrationField.getFlagsArray();
    for (let idx = 0; idx < integrateFlags.length; idx++) {
      if (hasFlag(integrateFlags[idx]!, 0x20)) {
        this.cells[idx] = setFlag(this.cells[idx]!, FLOW_LOS_MASK);
      }
    }
  }
}

function costInsideField(isInsideField: boolean, integrateCosts: Uint16Array, idx: number): number {
  return isInsideField ? integrateCosts[idx]! : INTEGRATED_COST_UNREACHABLE;
}

/** Diagonal directions (only if both adjacent cardinals are passable) */
function diagonalCostBetween(
  cardinalCost: number,
  otherCardinalCost: number,
  integrateCosts: Uint16Array,
  diagonalIdx: number,
): number {
  const cutsCorner = cardinalCost === INTEGRATED_COST_UNREACHABLE || otherCardinalCost === INTEGRATED_COST_UNREACHABLE;
  return cutsCorner ? INTEGRATED_COST_UNREACHABLE : integrateCosts[diagonalIdx]!;
}
