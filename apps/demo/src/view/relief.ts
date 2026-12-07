const LIGHT = normalize(-1, -1, 2);
const HEIGHT_UNIT_IN_CELLS = 1;

export const FLAT_SHADE = LIGHT[2];

export function cornerHeights(heights: Float32Array, cols: number, rows: number): Float32Array {
  const corners = new Float32Array((cols + 1) * (rows + 1));
  for (let cy = 0; cy <= rows; cy++) {
    for (let cx = 0; cx <= cols; cx++) {
      let sum = 0;
      let count = 0;
      for (let se = Math.max(0, cy - 1); se <= Math.min(rows - 1, cy); se++) {
        for (let ne = Math.max(0, cx - 1); ne <= Math.min(cols - 1, cx); ne++) {
          sum += heights[ne + se * cols]!;
          count++;
        }
      }
      corners[cx + cy * (cols + 1)] = count > 0 ? sum / count : 0;
    }
  }
  return corners;
}

export function tileShade(corners: Float32Array, cols: number, ne: number, se: number): number {
  const stride = cols + 1;
  const back = corners[ne + se * stride]!;
  const right = corners[ne + 1 + se * stride]!;
  const left = corners[ne + (se + 1) * stride]!;
  const front = corners[ne + 1 + (se + 1) * stride]!;
  const slopeX = ((right + front - back - left) / 2) * HEIGHT_UNIT_IN_CELLS;
  const slopeY = ((left + front - back - right) / 2) * HEIGHT_UNIT_IN_CELLS;
  const [nx, ny, nz] = normalize(-slopeX, -slopeY, 1);
  return Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
}

export function contourSegments(corners: Float32Array, cols: number, rows: number, step: number): number[] {
  const stride = cols + 1;
  const segments: number[] = [];
  const crossings: number[] = [];
  for (let se = 0; se < rows; se++) {
    for (let ne = 0; ne < cols; ne++) {
      const ring = [
        [ne, se, corners[ne + se * stride]!],
        [ne + 1, se, corners[ne + 1 + se * stride]!],
        [ne + 1, se + 1, corners[ne + 1 + (se + 1) * stride]!],
        [ne, se + 1, corners[ne + (se + 1) * stride]!],
      ] as const;
      const lowest = Math.min(ring[0][2], ring[1][2], ring[2][2], ring[3][2]);
      const highest = Math.max(ring[0][2], ring[1][2], ring[2][2], ring[3][2]);
      for (let level = Math.max(step, Math.ceil(lowest / step) * step); level <= highest; level += step) {
        crossings.length = 0;
        for (let edge = 0; edge < 4; edge++) {
          const [ax, ay, ah] = ring[edge]!;
          const [bx, by, bh] = ring[(edge + 1) % 4]!;
          if (ah < level === bh < level) {
            continue;
          }
          const t = (level - ah) / (bh - ah);
          crossings.push(ax + (bx - ax) * t, ay + (by - ay) * t);
        }
        for (let i = 0; i + 3 < crossings.length; i += 4) {
          segments.push(crossings[i]!, crossings[i + 1]!, crossings[i + 2]!, crossings[i + 3]!);
        }
      }
    }
  }
  return segments;
}

function normalize(x: number, y: number, z: number): readonly [number, number, number] {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}
