import type { AgentView, CrowdContext, NavigationView } from '../context.js';
import { integer, nonNegative, positive } from '../options.js';
import type { TargetAssigner, TargetRequest } from './types.js';

export interface SlotTargetsOptions {
  /** Distance between neighboring slots (cells); at least the body diameter keeps parked agents apart. Default 0.8. */
  readonly spacing?: number;
  /** Slots lie at most this many steps of a flood fill over passable cells from the goal cell. Default 6. */
  readonly searchRadius?: number;
}

interface Slot {
  readonly x: number;
  readonly y: number;
  readonly flood: number;
  readonly distSq: number;
}

const HEX_ROW_HEIGHT = Math.sqrt(3) / 2;

/**
 * A slot of its own for every agent: the points of a hexagonal lattice
 * around the goal cell center, so a group parks as a compact block instead
 * of pushing for one point.
 *
 * A slot is valid when a flood fill from the goal cell over passable cells
 * reaches its cell within `searchRadius` steps (so slots behind a wall drop
 * out), when its point keeps the agent's radius of clearance from blocked
 * cells, and when no other agent with the same goal holds it, whatever its
 * group. Slots are taken in the order (flood distance, distance to the
 * goal, ne, se), by agents in the order (distance to the goal, id). Agents
 * left over head for the goal cell center.
 *
 * Greedy: an agent may cross another's path sideways to reach its slot.
 */
export class SlotTargets implements TargetAssigner {
  private spacing = 0.8;
  private searchRadius = 6;

  constructor(options: SlotTargetsOptions = {}) {
    this.configure(options);
  }

  /** Change options while the simulation runs; omitted ones keep their value. */
  configure(options: SlotTargetsOptions): void {
    const spacing = positive('spacing', options.spacing ?? this.spacing);
    const searchRadius = integer(
      'searchRadius',
      nonNegative('searchRadius', options.searchRadius ?? this.searchRadius),
    );
    this.spacing = spacing;
    this.searchRadius = searchRadius;
  }

  /** Current options. */
  get options(): Required<SlotTargetsOptions> {
    return { spacing: this.spacing, searchRadius: this.searchRadius };
  }

  assign(ctx: CrowdContext, request: TargetRequest): void {
    const { goalNe, goalSe, agents: requested } = request;
    const agents = ctx.agents;
    const cx = goalNe + 0.5;
    const cy = goalSe + 0.5;
    const slots = this.slotsAround(ctx.navigation, goalNe, goalSe);
    const taken = this.heldSlots(agents, slots, goalNe, goalSe);
    const order = requested
      .map((index, k) => ({
        k,
        distSq: square(agents.x(index) - cx) + square(agents.y(index) - cy),
        id: agents.id(index),
      }))
      .sort((a, b) => a.distSq - b.distSq || a.id - b.id);
    for (const { k } of order) {
      const radius = agents.radius(requested[k]!);
      let chosen = -1;
      for (let s = 0; s < slots.length; s++) {
        if (!taken[s] && hasClearance(ctx.navigation, slots[s]!.x, slots[s]!.y, radius)) {
          chosen = s;
          break;
        }
      }
      if (chosen < 0) {
        request.targetX[k] = cx;
        request.targetY[k] = cy;
        continue;
      }
      taken[chosen] = 1;
      request.targetX[k] = slots[chosen]!.x;
      request.targetY[k] = slots[chosen]!.y;
    }
  }

  /** The lattice points around the goal whose cells the flood fill reaches, best first. */
  private slotsAround(nav: NavigationView, goalNe: number, goalSe: number): Slot[] {
    const flood = floodFill(nav, goalNe, goalSe, this.searchRadius);
    const reach = this.searchRadius + 1;
    const cx = goalNe + 0.5;
    const cy = goalSe + 0.5;
    const rowHeight = this.spacing * HEX_ROW_HEIGHT;
    const rows = Math.ceil(reach / rowHeight);
    const columns = Math.ceil(reach / this.spacing) + 1;
    const slots: Slot[] = [];
    for (let row = -rows; row <= rows; row++) {
      const y = cy + row * rowHeight;
      const shift = (row & 1) * 0.5;
      for (let column = -columns; column <= columns; column++) {
        const x = cx + (column + shift) * this.spacing;
        const steps = flood.at(Math.floor(x), Math.floor(y));
        if (steps >= 0) {
          slots.push({ x, y, flood: steps, distSq: square(x - cx) + square(y - cy) });
        }
      }
    }
    return slots.sort((a, b) => a.flood - b.flood || a.distSq - b.distSq || a.x - b.x || a.y - b.y);
  }

  /** 1 for every slot an agent with this goal already heads for (one whose target is not pending). */
  private heldSlots(agents: AgentView, slots: readonly Slot[], goalNe: number, goalSe: number): Uint8Array {
    const held = new Uint8Array(slots.length);
    const nearSq = square(this.spacing / 2);
    for (let j = 0; j < agents.count; j++) {
      if (!agents.hasGoal(j) || agents.targetPending(j) || agents.goalNe(j) !== goalNe || agents.goalSe(j) !== goalSe) {
        continue;
      }
      const tx = agents.targetX(j);
      const ty = agents.targetY(j);
      for (let s = 0; s < slots.length; s++) {
        if (square(slots[s]!.x - tx) + square(slots[s]!.y - ty) < nearSq) {
          held[s] = 1;
        }
      }
    }
    return held;
  }
}

/** Steps (4-neighborhood) from the goal cell over passable cells, up to `radius`; -1 where it does not reach. */
function floodFill(nav: NavigationView, goalNe: number, goalSe: number, radius: number) {
  const size = 2 * radius + 1;
  const steps = new Int32Array(size * size).fill(-1);
  const localIndex = (ne: number, se: number) =>
    Math.abs(ne - goalNe) > radius || Math.abs(se - goalSe) > radius
      ? -1
      : ne - goalNe + radius + (se - goalSe + radius) * size;
  const queue: number[] = [];
  if (!nav.isBlocked(goalNe, goalSe)) {
    steps[localIndex(goalNe, goalSe)] = 0;
    queue.push(goalNe, goalSe);
  }
  for (let head = 0; head < queue.length; head += 2) {
    const ne = queue[head]!;
    const se = queue[head + 1]!;
    const next = steps[localIndex(ne, se)]! + 1;
    if (next > radius) {
      continue;
    }
    for (const [dNe, dSe] of FOUR_NEIGHBORS) {
      const k = localIndex(ne + dNe, se + dSe);
      if (k >= 0 && steps[k] === -1 && !nav.isBlocked(ne + dNe, se + dSe)) {
        steps[k] = next;
        queue.push(ne + dNe, se + dSe);
      }
    }
  }
  return {
    at: (ne: number, se: number) => {
      const k = localIndex(ne, se);
      return k < 0 ? -1 : steps[k]!;
    },
  };
}

const FOUR_NEIGHBORS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** True when a body of `radius` centered at (x, y) overlaps no blocked cell. */
function hasClearance(nav: NavigationView, x: number, y: number, radius: number): boolean {
  for (let se = Math.floor(y - radius); se <= Math.floor(y + radius); se++) {
    for (let ne = Math.floor(x - radius); ne <= Math.floor(x + radius); ne++) {
      if (!nav.isBlocked(ne, se)) {
        continue;
      }
      const dx = x - Math.min(Math.max(x, ne), ne + 1);
      const dy = y - Math.min(Math.max(y, se), se + 1);
      if (dx * dx + dy * dy < radius * radius) {
        return false;
      }
    }
  }
  return true;
}

function square(value: number): number {
  return value * value;
}
