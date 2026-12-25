import { COST_IMPASSABLE } from './constants.js';
import type { TileDelta } from './types.js';

export function assertInteger(name: string, value: number): void {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${name} must be an integer, got ${value}`);
  }
}

export function assertCost(cost: number): void {
  if (!Number.isInteger(cost) || cost < 0 || cost > COST_IMPASSABLE) {
    throw new RangeError(`cost must be an integer from 0 to ${COST_IMPASSABLE}, got ${cost}`);
  }
}

export function assertWholeCell(name: string, { ne, se }: TileDelta): void {
  if (isFractional(ne) || isFractional(se)) {
    throw new RangeError(`${name} must be a whole cell, got ${ne},${se}`);
  }
}

function isFractional(value: number): boolean {
  return Number.isFinite(value) && !Number.isInteger(value);
}
