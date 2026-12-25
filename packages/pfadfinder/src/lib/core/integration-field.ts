import { clearFlag, hasFlag, setFlag } from '../../shared/bit-ops.js';
import {
  COST_IMPASSABLE,
  COST_MIN,
  INTEGRATE_FOUND_MASK,
  INTEGRATE_LOS_MASK,
  INTEGRATE_TARGET_MASK,
  INTEGRATE_WAVEFRONT_BLOCKED_MASK,
  INTEGRATED_COST_START,
  INTEGRATED_COST_UNREACHABLE,
} from '../../shared/constants.js';
import { indexToX, indexToY, tileToIndex, xyToIndex } from '../../shared/coordinates.js';
import type { SectorId, TileDelta } from '../../shared/types.js';
import type { Portal } from '../graph/portal.js';
import { bresenhamLine } from '../internal/bresenham.js';
import type { CostField } from './cost-field.js';

interface LosCorner {
  readonly x: number;
  readonly y: number;
}

/**
 * Integration field for flow-field pathfinding.
 * Stores accumulated cost (Uint16Array) and per-cell flags (Uint8Array).
 *
 * Two-phase integration:
 * 1. LOS pass — marks cells in line-of-sight to target, finds wavefront-blocked cells
 * 2. Cost integration — Dijkstra-like wavefront expansion from target outward
 */
export class IntegrationField {
  private readonly size: number;
  private readonly costs: Uint16Array;
  private readonly flags: Uint8Array;

  constructor(size: number) {
    this.size = size;
    this.costs = new Uint16Array(size * size).fill(INTEGRATED_COST_UNREACHABLE);
    this.flags = new Uint8Array(size * size);
  }

  getSize(): number {
    return this.size;
  }

  getCost(idx: number): number {
    return this.costs[idx]!;
  }

  getFlags(idx: number): number {
    return this.flags[idx]!;
  }

  getCosts(): Uint16Array {
    return this.costs;
  }

  getFlagsArray(): Uint8Array {
    return this.flags;
  }

  reset(): void {
    this.costs.fill(INTEGRATED_COST_UNREACHABLE);
    this.flags.fill(0);
  }

  /**
   * Create a copy of this field (costs + flags).
   * Used for copy-on-read cache semantics.
   */
  clone(): IntegrationField {
    const copy = new IntegrationField(this.size);
    copy.costs.set(this.costs);
    copy.flags.set(this.flags);
    return copy;
  }

  /** @deprecated Without a replacement: the library stores portal fields without these flags. */
  resetDynamicFlags(): void {
    const mask = ~(INTEGRATE_LOS_MASK | INTEGRATE_WAVEFRONT_BLOCKED_MASK | INTEGRATE_FOUND_MASK) & 0xff;
    for (let i = 0; i < this.flags.length; i++) {
      this.flags[i] = this.flags[i]! & mask;
    }
  }

  /**
   * LOS integration from a target cell within this sector.
   * Returns indices of wavefront-blocked cells for subsequent cost integration.
   */
  integrateLos(costField: CostField, target: TileDelta): number[] {
    const targetIdx = tileToIndex(target, this.size);
    let startCost = INTEGRATED_COST_START;

    this.costs[targetIdx] = startCost;
    this.flags[targetIdx] = setFlag(this.flags[targetIdx]!, INTEGRATE_TARGET_MASK);

    const startCells: number[] = [];

    if (costField.getCost(targetIdx) > COST_MIN) {
      this.flags[targetIdx] = setFlag(this.flags[targetIdx]!, INTEGRATE_FOUND_MASK);
      this.flags[targetIdx] = setFlag(this.flags[targetIdx]!, INTEGRATE_LOS_MASK);

      this.pushNeighbors(targetIdx, startCells);
      startCost += 1;
    } else {
      startCells.push(targetIdx);
    }

    return this.integrateLosWave(costField, target, startCost, startCells);
  }

  /**
   * LOS integration from a portal boundary.
   * Transfers LOS/wavefront flags from the other sector's integration field.
   *
   * The wave only starts from portal cells that see the target, so on its
   * own this leaves every cell out of sight without a cost. Integrate the
   * costs first (`integrateCostPortal()`); this pass then adds the marks.
   */
  integrateLosPortal(
    costField: CostField,
    other: IntegrationField,
    otherSectorId: SectorId,
    portal: Portal,
    target: TileDelta,
  ): number[] {
    const wavefrontBlockedPortal: number[] = [];
    const startCells: number[] = [];

    const exitStart = portal.getExitStart(otherSectorId);
    const exitEnd = portal.getExitEnd(otherSectorId);
    const entryStart = portal.getEntryStart(otherSectorId);

    const xDiff = exitStart.ne - entryStart.ne;
    const yDiff = exitStart.se - entryStart.se;

    const costCells = costField.getCosts();
    const otherFlags = other.getFlagsArray();

    const transferMask = INTEGRATE_LOS_MASK | INTEGRATE_WAVEFRONT_BLOCKED_MASK;

    for (let y = exitStart.se; y <= exitEnd.se; y++) {
      for (let x = exitStart.ne; x <= exitEnd.ne; x++) {
        const targetIdx = xyToIndex(x, y, this.size);
        const entryIdx = xyToIndex(x - xDiff, y - yDiff, this.size);

        const transferred = otherFlags[entryIdx]! & transferMask;
        this.costs[targetIdx] = INTEGRATED_COST_START;
        this.flags[targetIdx] = setFlag(transferred, INTEGRATE_TARGET_MASK);

        if (transferred === 0) {
          continue;
        }

        if (costCells[targetIdx]! > COST_MIN || hasFlag(transferred, INTEGRATE_WAVEFRONT_BLOCKED_MASK)) {
          const blockedMask = INTEGRATE_WAVEFRONT_BLOCKED_MASK | INTEGRATE_FOUND_MASK;
          this.flags[targetIdx] = setFlag(this.flags[targetIdx]!, blockedMask);
          wavefrontBlockedPortal.push(targetIdx);
          this.castShadows(costField, target, targetIdx, wavefrontBlockedPortal);
        } else {
          startCells.push(targetIdx);
        }
      }
    }

    if (startCells.length === 0) {
      return wavefrontBlockedPortal;
    }

    const wavefrontBlockedMain = this.integrateLosWave(costField, target, INTEGRATED_COST_START, startCells);
    return [...wavefrontBlockedMain, ...wavefrontBlockedPortal];
  }

  /**
   * Core LOS wavefront algorithm. Expands from start cells outward,
   * marking LOS cells and detecting wavefront-blocked cells via Bresenham.
   */
  private integrateLosWave(costField: CostField, target: TileDelta, startCost: number, startWave: number[]): number[] {
    const wavefrontBlocked: number[] = [];
    const costCells = costField.getCosts();
    let currentWave = startWave;
    let nextWave: number[] = [];
    let waveCost = startCost;

    do {
      for (let i = 0; i < currentWave.length; i++) {
        const idx = currentWave[i]!;
        const flags = this.flags[idx]!;

        if (hasFlag(flags, INTEGRATE_FOUND_MASK)) {
          continue;
        }
        if (hasFlag(flags, INTEGRATE_WAVEFRONT_BLOCKED_MASK)) {
          this.setBlockedCost(idx, waveCost, costCells[idx]!);
          this.flags[idx] = setFlag(flags, INTEGRATE_FOUND_MASK);
          continue;
        }

        this.flags[idx] = setFlag(flags, INTEGRATE_FOUND_MASK);
        const cellCost = costCells[idx]!;

        if (cellCost > COST_MIN) {
          this.integrateLosObstacle(costField, target, idx, waveCost, wavefrontBlocked);
          continue;
        }

        this.costs[idx] = waveCost;
        this.flags[idx] = setFlag(this.flags[idx]!, INTEGRATE_LOS_MASK);
        this.pushNeighbors(idx, nextWave);
      }

      waveCost += 1;
      currentWave = nextWave;
      nextWave = [];
    } while (currentWave.length > 0);

    return wavefrontBlocked;
  }

  private integrateLosObstacle(
    costField: CostField,
    target: TileDelta,
    idx: number,
    waveCost: number,
    wavefrontBlocked: number[],
  ): void {
    const cellCost = costField.getCost(idx);
    if (cellCost !== COST_IMPASSABLE) {
      wavefrontBlocked.push(idx);
      this.setBlockedCost(idx, waveCost, cellCost);
      this.flags[idx] = setFlag(this.flags[idx]!, INTEGRATE_WAVEFRONT_BLOCKED_MASK);
    }
    this.castShadows(costField, target, idx, wavefrontBlocked);
  }

  private setBlockedCost(idx: number, waveCost: number, cellCost: number): void {
    // Clamp: see updateNeighbor for the overflow rationale.
    this.costs[idx] = Math.min(waveCost - 1 + Math.max(cellCost, COST_MIN), INTEGRATED_COST_UNREACHABLE - 1);
  }

  private castShadows(costField: CostField, target: TileDelta, blockerIdx: number, wavefrontBlocked: number[]): void {
    const costCells = costField.getCosts();
    const blocker = { ne: indexToX(blockerIdx, this.size), se: indexToY(blockerIdx, this.size) };

    for (const corner of findLosCorners(costField, target, blocker)) {
      for (const idx of bresenhamLine(target, corner.x, corner.y, this.size)) {
        if (costCells[idx]! > COST_MIN) {
          break;
        }
        this.flags[idx] = setFlag(clearFlag(this.flags[idx]!, INTEGRATE_LOS_MASK), INTEGRATE_WAVEFRONT_BLOCKED_MASK);
        wavefrontBlocked.push(idx);
      }
    }
  }

  private pushNeighbors(idx: number, cells: number[]): void {
    const x = indexToX(idx, this.size);
    const y = indexToY(idx, this.size);

    if (y > 0) {
      cells.push(idx - this.size);
    }
    if (x > 0) {
      cells.push(idx - 1);
    }
    if (y < this.size - 1) {
      cells.push(idx + this.size);
    }
    if (x < this.size - 1) {
      cells.push(idx + 1);
    }
  }

  /**
   * Cost integration from a target cell within this sector.
   * Dijkstra-like wavefront expansion using 4-connected neighbors.
   */
  integrateCost(costField: CostField, target: TileDelta): void {
    const targetIdx = tileToIndex(target, this.size);
    this.costs[targetIdx] = INTEGRATED_COST_START;
    this.flags[targetIdx] = setFlag(this.flags[targetIdx]!, INTEGRATE_TARGET_MASK);
    this.integrateCostWave(costField, [targetIdx]);
  }

  /**
   * Cost integration from a portal boundary.
   * Portal cells act as multiple target/start cells.
   */
  integrateCostPortal(costField: CostField, otherSectorId: SectorId, portal: Portal): void {
    const startCells: number[] = [];
    const exitStart = portal.getExitStart(otherSectorId);
    const exitEnd = portal.getExitEnd(otherSectorId);

    for (let y = exitStart.se; y <= exitEnd.se; y++) {
      for (let x = exitStart.ne; x <= exitEnd.ne; x++) {
        const targetIdx = xyToIndex(x, y, this.size);
        this.costs[targetIdx] = INTEGRATED_COST_START;
        this.flags[targetIdx] = setFlag(this.flags[targetIdx]!, INTEGRATE_TARGET_MASK);
        startCells.push(targetIdx);
      }
    }

    this.integrateCostWave(costField, startCells);
  }

  /**
   * Cost integration from wavefront-blocked cells (after LOS pass).
   *
   * Only cells the LOS wave gave a cost can seed it: a shadow line can run
   * diagonally through a wall corner into a pocket the wave never reaches,
   * and such a cell would spread the "unreachable" sentinel (clamped to
   * 65534) as if it were a real cost, making the pocket look walkable.
   */
  integrateCostFromWavefront(costField: CostField, startCells: number[]): void {
    this.integrateCostWave(
      costField,
      startCells.filter(idx => this.costs[idx]! < INTEGRATED_COST_UNREACHABLE),
    );
  }

  private integrateCostWave(costField: CostField, startCells: number[]): void {
    let currentWave = startCells;
    let nextWave: number[] = [];

    const costCells = costField.getCosts();

    while (currentWave.length > 0) {
      for (let i = 0; i < currentWave.length; i++) {
        const idx = currentWave[i]!;
        const x = indexToX(idx, this.size);
        const y = indexToY(idx, this.size);
        const integratedCurrent = this.costs[idx]!;

        if (y > 0) {
          this.updateNeighbor(idx - this.size, costCells[idx - this.size]!, integratedCurrent, nextWave);
        }
        if (x > 0) {
          this.updateNeighbor(idx - 1, costCells[idx - 1]!, integratedCurrent, nextWave);
        }
        if (y < this.size - 1) {
          this.updateNeighbor(idx + this.size, costCells[idx + this.size]!, integratedCurrent, nextWave);
        }
        if (x < this.size - 1) {
          this.updateNeighbor(idx + 1, costCells[idx + 1]!, integratedCurrent, nextWave);
        }
      }

      currentWave = nextWave;
      nextWave = [];
    }
  }

  private updateNeighbor(idx: number, cellCost: number, integratedCost: number, wave: number[]): void {
    if (cellCost === COST_IMPASSABLE) {
      return;
    }

    // Clamp to 65534: INTEGRATED_COST_UNREACHABLE (65535) is the sentinel
    // for "not yet integrated" and must never appear as a real cost. A
    // wrapped Uint16 would otherwise make cells past the wrap look closer
    // than they are and corrupt the flow field.
    const cost = Math.min(integratedCost + Math.max(cellCost, COST_MIN), INTEGRATED_COST_UNREACHABLE - 1);
    if (cost < this.costs[idx]!) {
      this.costs[idx] = cost;
      wave.push(idx);
    }
  }
}

/**
 * Identifies LOS corner points around a blocking cell.
 * Corners are positions where the blocking cell's edge neighbors
 * are passable (min cost), creating a shadow edge.
 */
function findLosCorners(costField: CostField, target: TileDelta, blocker: TileDelta): LosCorner[] {
  const { ne, se } = blocker;
  const towardTargetX = ne < target.ne ? 1 : -1;
  const towardTargetY = se < target.se ? 1 : -1;
  const corners: LosCorner[] = [];

  const isOpenX = (sideX: number): boolean => hasMinCost(costField, ne + sideX, se);
  const isOpenY = (sideY: number): boolean => hasMinCost(costField, ne, se + sideY);
  const addCornerIf = (open: boolean, sideX: number, sideY: number): void => {
    if (open) {
      corners.push({ x: sideX > 0 ? ne + 1 : ne, y: sideY > 0 ? se + 1 : se });
    }
  };

  if (ne === target.ne) {
    addCornerIf(isOpenX(-1), -1, towardTargetY);
    addCornerIf(isOpenX(1), 1, towardTargetY);
  } else if (se === target.se) {
    addCornerIf(isOpenY(-1), towardTargetX, -1);
    addCornerIf(isOpenY(1), towardTargetX, 1);
  } else {
    addCornerIf(isOpenX(towardTargetX) && isOpenY(-towardTargetY), towardTargetX, -towardTargetY);
    addCornerIf(isOpenX(-towardTargetX) && isOpenY(towardTargetY), -towardTargetX, towardTargetY);
  }

  return corners;
}

function hasMinCost(costField: CostField, x: number, y: number): boolean {
  const size = costField.getSize();
  return x >= 0 && y >= 0 && x < size && y < size && costField.getCost(x, y) <= COST_MIN;
}
