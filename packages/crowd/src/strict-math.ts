import type { CrowdMath } from './context.js';

export const strictMath: CrowdMath = { exp: strictExp, cos: strictCos, sin: strictSin };

export const nativeMath: CrowdMath = { exp: Math.exp, cos: Math.cos, sin: Math.sin };

const INV_LN2 = Math.LOG2E;
const LN2_HI = 0.6931471803691238;
const LN2_LO = 1.9082149292705877e-10;
const EXP_OVERFLOW_THRESHOLD = 709.782712893384;
const EXP_UNDERFLOW_THRESHOLD = -745.1332191019412;

const TWO_OVER_PI = 0.6366197723675814;
const HALF_PI_HI = 1.5707963267341256;
const HALF_PI_MID = 6.077100506303966e-11;
const HALF_PI_LO = 2.0222662487111665e-21;

const inverseFactorials = taylorCoefficients(18);

export function strictExp(x: number): number {
  if (Number.isNaN(x)) {
    return Number.NaN;
  }
  if (x > EXP_OVERFLOW_THRESHOLD) {
    return Number.POSITIVE_INFINITY;
  }
  if (x < EXP_UNDERFLOW_THRESHOLD) {
    return 0;
  }
  const k = Math.floor(x * INV_LN2 + 0.5);
  const r = x - k * LN2_HI - k * LN2_LO;
  let sum = inverseFactorials[13]!;
  for (let n = 12; n >= 0; n--) {
    sum = sum * r + inverseFactorials[n]!;
  }
  return scaleByPowerOfTwo(sum, k);
}

export function strictSin(x: number): number {
  return sinShiftedByQuarterTurns(x, 0);
}

export function strictCos(x: number): number {
  return sinShiftedByQuarterTurns(x, 1);
}

function sinShiftedByQuarterTurns(x: number, quarterTurns: number): number {
  if (!Number.isFinite(x)) {
    return Number.NaN;
  }
  const k = Math.floor(x * TWO_OVER_PI + 0.5);
  const r = x - k * HALF_PI_HI - k * HALF_PI_MID - k * HALF_PI_LO;
  const quadrant = (((k + quarterTurns) % 4) + 4) % 4;
  const value = quadrant % 2 === 0 ? sinPolynomial(r) : cosPolynomial(r);
  return quadrant < 2 ? value : -value;
}

function sinPolynomial(r: number): number {
  const r2 = r * r;
  let sum = 0;
  for (let n = 17; n >= 1; n -= 2) {
    sum = sum * r2 + (n % 4 === 1 ? inverseFactorials[n]! : -inverseFactorials[n]!);
  }
  return sum * r;
}

function cosPolynomial(r: number): number {
  const r2 = r * r;
  let sum = 0;
  for (let n = 18; n >= 0; n -= 2) {
    sum = sum * r2 + (n % 4 === 0 ? inverseFactorials[n]! : -inverseFactorials[n]!);
  }
  return sum;
}

function taylorCoefficients(maxDegree: number): Float64Array {
  const coefficients = new Float64Array(maxDegree + 1);
  coefficients[0] = 1;
  for (let n = 1; n <= maxDegree; n++) {
    coefficients[n] = coefficients[n - 1]! / n;
  }
  return coefficients;
}

const powerOfTwoBits = new DataView(new ArrayBuffer(8));

function powerOfTwo(exponentBetweenMinus1022And1023: number): number {
  powerOfTwoBits.setUint32(0, (exponentBetweenMinus1022And1023 + 1023) * 0x100000);
  powerOfTwoBits.setUint32(4, 0);
  return powerOfTwoBits.getFloat64(0);
}

function scaleByPowerOfTwo(value: number, k: number): number {
  if (k > 1023) {
    return value * powerOfTwo(1023) * powerOfTwo(k - 1023);
  }
  if (k < -1022) {
    return value * powerOfTwo(-1022) * powerOfTwo(k + 1022);
  }
  return value * powerOfTwo(k);
}
