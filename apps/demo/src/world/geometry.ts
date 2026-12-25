import type { Waypoint } from '@leptoquark1/openage-pfadfinder';

/** Edge length of one grid cell in CSS pixels. */
export const CELL_SIZE = 32;

/** Cells per sector edge — the subdivision the portal graph is built on. */
export const SECTOR_SIZE = 8;

export interface Point {
  x: number;
  y: number;
}

export interface CellRange {
  readonly minNe: number;
  readonly maxNe: number;
  readonly minSe: number;
  readonly maxSe: number;
}

export function cellCenter({ ne, se }: Waypoint): Point {
  return { x: ne * CELL_SIZE + CELL_SIZE / 2, y: se * CELL_SIZE + CELL_SIZE / 2 };
}

export function cellsUnderBox(px: number, py: number, size: number): CellRange {
  const half = size / 2;
  return {
    minNe: Math.floor((px - half) / CELL_SIZE),
    maxNe: Math.floor((px + half) / CELL_SIZE),
    minSe: Math.floor((py - half) / CELL_SIZE),
    maxSe: Math.floor((py + half) / CELL_SIZE),
  };
}

export function intersect(a: CellRange, b: CellRange): CellRange {
  return {
    minNe: Math.max(a.minNe, b.minNe),
    maxNe: Math.min(a.maxNe, b.maxNe),
    minSe: Math.max(a.minSe, b.minSe),
    maxSe: Math.min(a.maxSe, b.maxSe),
  };
}

export function rangeContains(range: CellRange, ne: number, se: number): boolean {
  return ne >= range.minNe && ne <= range.maxNe && se >= range.minSe && se <= range.maxSe;
}

export function cellsIn({ minNe, maxNe, minSe, maxSe }: CellRange): Waypoint[] {
  const cells: Waypoint[] = [];
  for (let se = minSe; se <= maxSe; se++) {
    for (let ne = minNe; ne <= maxNe; ne++) {
      cells.push({ ne, se });
    }
  }
  return cells;
}

export function neighborsOf({ ne, se }: Waypoint): Waypoint[] {
  return [
    { ne: ne - 1, se },
    { ne: ne + 1, se },
    { ne, se: se - 1 },
    { ne, se: se + 1 },
  ];
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
