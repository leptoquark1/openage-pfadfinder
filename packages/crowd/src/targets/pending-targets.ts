import type { AgentStore } from '../agents.js';
import type { CostChange } from '../congestion/types.js';
import type { CrowdContext } from '../context.js';
import type { GridNavigation } from '../navigation.js';
import type { TargetAssigner, TargetRequest } from './types.js';

/** Assigns a target to every agent that waits for one, together with the agents of its group with the same goal. */
export function assignPendingTargets(store: AgentStore, targets: TargetAssigner, ctx: CrowdContext): void {
  targets.prepare?.(ctx);
  const batches = new Map<string, number[]>();
  for (let i = 0; i < store.count; i++) {
    if (!store.tgtPending[i]) {
      continue;
    }
    const key = `${store.grp[i]},${store.goalX[i]},${store.goalY[i]}`;
    const batch = batches.get(key);
    if (batch) {
      batch.push(i);
    } else {
      batches.set(key, [i]);
    }
  }
  for (const agents of batches.values()) {
    assignBatch(store, targets, ctx, agents);
  }
}

function assignBatch(store: AgentStore, targets: TargetAssigner, ctx: CrowdContext, agents: readonly number[]): void {
  const first = agents[0]!;
  const request: TargetRequest = {
    group: store.grp[first]!,
    goalNe: store.goalX[first]!,
    goalSe: store.goalY[first]!,
    agents,
    targetX: new Float64Array(agents.length),
    targetY: new Float64Array(agents.length),
  };
  targets.assign(ctx, request);
  agents.forEach((i, k) => {
    store.tgtX[i] = request.targetX[k]!;
    store.tgtY[i] = request.targetY[k]!;
    store.tgtPending[i] = 0;
  });
}

/** Marks the targets on or next to a changed cell as pending. */
export function reassignTargetsNear(store: AgentStore, nav: GridNavigation, changes: readonly CostChange[]): void {
  store.compact();
  const changedCells = new Set(changes.map(({ ne, se }) => ne + se * nav.width));
  for (let i = 0; i < store.count; i++) {
    if (store.goalSet[i] && !store.tgtPending[i] && isTargetNear(store, nav, i, changedCells)) {
      store.tgtPending[i] = 1;
    }
  }
}

function isTargetNear(store: AgentStore, nav: GridNavigation, i: number, cells: ReadonlySet<number>): boolean {
  const ne = Math.floor(store.tgtX[i]!);
  const se = Math.floor(store.tgtY[i]!);
  for (let dSe = -1; dSe <= 1; dSe++) {
    for (let dNe = -1; dNe <= 1; dNe++) {
      if (cells.has(ne + dNe + (se + dSe) * nav.width)) {
        return true;
      }
    }
  }
  return false;
}
