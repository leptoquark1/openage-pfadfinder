import { type AgentStore, stateCode } from './agents.js';
import type { ArrivalAction } from './arrival/types.js';
import type { CrowdTuning } from './simulation.js';
import type { SpatialHash } from './spatial-hash.js';
import { AgentState } from './types.js';

export const STATUS_OK = 1;
export const STATUS_UNREACHABLE = 2;
const STATUS_HOLD = 3;
const STATUS_YIELD = 4;
const STATUS_SETTLE = 5;
export const ARRIVAL_STATUS: Readonly<Record<ArrivalAction, number>> = {
  hold: STATUS_HOLD,
  yield: STATUS_YIELD,
  settle: STATUS_SETTLE,
};
const IDLE_CODE = stateCode(AgentState.IDLE);
const ARRIVED_CODE = stateCode(AgentState.ARRIVED);
const YIELDING_CODE = stateCode(AgentState.YIELDING);
const STUCK_PROGRESS = 0.25;

export interface MovedAgents {
  readonly store: AgentStore;
  readonly hash: SpatialHash;
  /** What the guidance or the arrival behavior reported for each agent this tick. */
  readonly status: Uint8Array;
  readonly tuning: Required<CrowdTuning>;
  readonly dt: number;
}

/** True when an agent follows the guidance: it has a goal and does not rest there. */
export function isGuided(store: AgentStore, i: number): boolean {
  return store.goalSet[i] === 1 && !isResting(store, i);
}

function isResting(store: AgentStore, i: number): boolean {
  const state = store.stateCode[i];
  return state === ARRIVED_CODE || state === YIELDING_CODE;
}

/** Updates the state of every agent from its position and status after the move. */
export function updateStates(moved: MovedAgents): void {
  const { store, status, tuning } = moved;
  for (let i = 0; i < store.count; i++) {
    if (!isGuided(store, i)) {
      updateRestingState(store, i, status[i]!);
    } else if (reachesTarget(store, i, tuning.arrivalRadius) || touchesArrived(moved, i)) {
      store.stateCode[i] = ARRIVED_CODE;
      store.settle(i);
    } else if (status[i] === STATUS_UNREACHABLE) {
      store.stateCode[i] = stateCode(AgentState.UNREACHABLE);
      restartStallTimer(store, i);
    } else {
      updateStallTimer(moved, i);
      store.stateCode[i] = stateCode(store.stall[i]! >= tuning.stuckTime ? AgentState.STUCK : AgentState.MOVING);
    }
  }
}

function updateRestingState(store: AgentStore, i: number, status: number): void {
  if (status === STATUS_YIELD) {
    store.stateCode[i] = YIELDING_CODE;
    return;
  }
  if (status === STATUS_SETTLE) {
    store.settle(i);
  }
  store.stateCode[i] = store.goalSet[i] ? ARRIVED_CODE : IDLE_CODE;
}

function reachesTarget(store: AgentStore, i: number, arrivalRadius: number): boolean {
  const gx = store.tgtX[i]! - store.px[i]!;
  const gy = store.tgtY[i]! - store.py[i]!;
  return gx * gx + gy * gy <= arrivalRadius * arrivalRadius;
}

function updateStallTimer({ store, tuning, dt }: MovedAgents, i: number): void {
  const mx = store.px[i]! - store.refX[i]!;
  const my = store.py[i]! - store.refY[i]!;
  const limit = Math.min(tuning.stuckDistance, STUCK_PROGRESS * store.speed[i]! * tuning.stuckTime);
  if (mx * mx + my * my >= limit * limit) {
    restartStallTimer(store, i);
  } else {
    store.stall[i]! += dt;
  }
}

function restartStallTimer(store: AgentStore, i: number): void {
  store.refX[i] = store.px[i]!;
  store.refY[i] = store.py[i]!;
  store.stall[i] = 0;
}

function touchesArrived({ store, hash, tuning }: MovedAgents, i: number): boolean {
  const chainGap = tuning.arrivalChainGap;
  if (chainGap <= 0) {
    return false;
  }
  const ri = store.rad[i]!;
  const n = hash.gather(store.px[i]!, store.py[i]!, ri + store.maxRadius + chainGap);
  const candidates = hash.candidates();
  for (let c = 0; c < n; c++) {
    const j = candidates[c]!;
    if (j === i || !isResting(store, j) || !sharesGoal(store, i, j)) {
      continue;
    }
    const limit = ri + store.rad[j]! + chainGap;
    const dx = store.px[j]! - store.px[i]!;
    const dy = store.py[j]! - store.py[i]!;
    if (dx * dx + dy * dy <= limit * limit) {
      return true;
    }
  }
  return false;
}

function sharesGoal({ goalSet, grp, goalX, goalY }: AgentStore, i: number, j: number): boolean {
  return goalSet[j] === 1 && grp[j] === grp[i] && goalX[j] === goalX[i] && goalY[j] === goalY[i];
}
