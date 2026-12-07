export const HEIGHT_MAX = 8;
export const SLOPE_FREE = 0.2;
export const CLIFF_STEEPNESS = 1.5;
export const SLOPE_COST_MAX = 8;
export const BRUSH_RADIUS = 3;
export const BRUSH_STEP = 0.3;

const HILLS_STEEPNESS_LIMIT = 0.9 * CLIFF_STEEPNESS;
const HILLS_OCTAVES = [
  { spacing: 16, amplitude: 1 },
  { spacing: 8, amplitude: 0.5 },
  { spacing: 4, amplitude: 0.25 },
] as const;
const HILLS_SHAPE_EXPONENT = 1.5;

export interface CellRect {
  readonly minNe: number;
  readonly minSe: number;
  readonly maxNe: number;
  readonly maxSe: number;
}

export function steepness(heights: Float32Array, cols: number, rows: number, ne: number, se: number): number {
  const idx = ne + se * cols;
  const height = heights[idx]!;
  let steepest = 0;
  if (ne > 0) {
    steepest = Math.max(steepest, Math.abs(height - heights[idx - 1]!));
  }
  if (ne < cols - 1) {
    steepest = Math.max(steepest, Math.abs(height - heights[idx + 1]!));
  }
  if (se > 0) {
    steepest = Math.max(steepest, Math.abs(height - heights[idx - cols]!));
  }
  if (se < rows - 1) {
    steepest = Math.max(steepest, Math.abs(height - heights[idx + cols]!));
  }
  return steepest;
}

export function slopeSurcharge(cellSteepness: number): number {
  if (cellSteepness <= SLOPE_FREE) {
    return 0;
  }
  return Math.ceil(((cellSteepness - SLOPE_FREE) / (CLIFF_STEEPNESS - SLOPE_FREE)) * SLOPE_COST_MAX);
}

export function isCliff(cellSteepness: number): boolean {
  return cellSteepness > CLIFF_STEEPNESS;
}

export function sculpt(
  heights: Float32Array,
  cols: number,
  rows: number,
  x: number,
  y: number,
  amount: number,
): CellRect | null {
  const minNe = Math.max(0, Math.floor(x - BRUSH_RADIUS));
  const maxNe = Math.min(cols - 1, Math.floor(x + BRUSH_RADIUS));
  const minSe = Math.max(0, Math.floor(y - BRUSH_RADIUS));
  const maxSe = Math.min(rows - 1, Math.floor(y + BRUSH_RADIUS));
  let changed: CellRect | null = null;
  for (let se = minSe; se <= maxSe; se++) {
    for (let ne = minNe; ne <= maxNe; ne++) {
      const distance = Math.hypot(ne + 0.5 - x, se + 0.5 - y);
      if (distance >= BRUSH_RADIUS) {
        continue;
      }
      const idx = ne + se * cols;
      const falloff = 0.5 * (1 + Math.cos((Math.PI * distance) / BRUSH_RADIUS));
      const next = Math.min(HEIGHT_MAX, Math.max(0, heights[idx]! + amount * falloff));
      if (next === heights[idx]) {
        continue;
      }
      heights[idx] = next;
      changed = changed
        ? {
            minNe: Math.min(changed.minNe, ne),
            minSe: Math.min(changed.minSe, se),
            maxNe: Math.max(changed.maxNe, ne),
            maxSe: Math.max(changed.maxSe, se),
          }
        : { minNe: ne, minSe: se, maxNe: ne, maxSe: se };
    }
  }
  return changed;
}

export function generateHills(cols: number, rows: number, random: () => number = Math.random): Float32Array {
  const noise = new Float32Array(cols * rows);
  for (const { spacing, amplitude } of HILLS_OCTAVES) {
    addValueNoiseOctave(noise, cols, rows, spacing, amplitude, random);
  }

  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  for (const value of noise) {
    lowest = Math.min(lowest, value);
    highest = Math.max(highest, value);
  }
  const range = highest - lowest || 1;
  const heights = noise.map(value => ((value - lowest) / range) ** HILLS_SHAPE_EXPONENT * HEIGHT_MAX);

  let maxSteepness = 0;
  for (let se = 0; se < rows; se++) {
    for (let ne = 0; ne < cols; ne++) {
      maxSteepness = Math.max(maxSteepness, steepness(heights, cols, rows, ne, se));
    }
  }
  if (maxSteepness >= HILLS_STEEPNESS_LIMIT) {
    const scale = HILLS_STEEPNESS_LIMIT / maxSteepness;
    for (let idx = 0; idx < heights.length; idx++) {
      heights[idx] = heights[idx]! * scale;
    }
  }
  return heights;
}

function addValueNoiseOctave(
  noise: Float32Array,
  cols: number,
  rows: number,
  spacing: number,
  amplitude: number,
  random: () => number,
): void {
  const latticeCols = Math.ceil(cols / spacing) + 2;
  const latticeRows = Math.ceil(rows / spacing) + 2;
  const lattice = Float32Array.from({ length: latticeCols * latticeRows }, () => random());
  const smoothstep = (t: number) => t * t * (3 - 2 * t);
  for (let se = 0; se < rows; se++) {
    const ly = (se + 0.5) / spacing;
    const row = Math.floor(ly);
    const ty = smoothstep(ly - row);
    for (let ne = 0; ne < cols; ne++) {
      const lx = (ne + 0.5) / spacing;
      const col = Math.floor(lx);
      const tx = smoothstep(lx - col);
      const at = (c: number, r: number) => lattice[c + r * latticeCols]!;
      const top = at(col, row) + (at(col + 1, row) - at(col, row)) * tx;
      const bottom = at(col, row + 1) + (at(col + 1, row + 1) - at(col, row + 1)) * tx;
      noise[ne + se * cols]! += (top + (bottom - top) * ty) * amplitude;
    }
  }
}
