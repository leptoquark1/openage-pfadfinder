import { COST_IMPASSABLE } from '@leptoquark1/openage-pfadfinder';

export function positive(name: string, value: number): number {
  if (!(value > 0) || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a positive number, got ${value}`);
  }
  return value;
}

export function nonNegative(name: string, value: number): number {
  if (!(value >= 0) || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a non-negative number, got ${value}`);
  }
  return value;
}

export function integer(name: string, value: number): number {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${name} must be an integer, got ${value}`);
  }
  return value;
}

export function cellCost(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > COST_IMPASSABLE) {
    throw new RangeError(`${name} must be an integer from 0 to ${COST_IMPASSABLE}, got ${value}`);
  }
  return value;
}
