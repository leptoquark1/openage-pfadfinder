import type { CostField, Grid, SectorId } from '@leptoquark1/openage-pfadfinder';
import type { AgentStore } from './agents.js';
import type { ArrivalBehavior } from './arrival/types.js';
import type { OverlapResolver } from './collision/overlap.js';
import type { CongestionModel } from './congestion/types.js';
import type { GuidanceProvider } from './guidance/types.js';
import type { CrowdLifecycle } from './lifecycle.js';
import type { GridNavigation } from './navigation.js';
import { positive } from './options.js';
import type { CrowdTuning } from './simulation.js';
import { componentFingerprint, SnapshotError, SnapshotReader, SnapshotWriter } from './snapshot.js';
import type { VelocitySolver } from './solvers/types.js';
import type { PreferredVelocityModifier } from './steering/types.js';
import type { TargetAssigner } from './targets/types.js';

export interface SimulationParts {
  readonly timestep: number;
  readonly math: 'native' | 'strict';
  readonly tuning: Required<CrowdTuning>;
  readonly grid: Grid;
  readonly nav: GridNavigation;
  readonly store: AgentStore;
  readonly guidance: GuidanceProvider;
  readonly modifiers: readonly PreferredVelocityModifier[];
  readonly solver: VelocitySolver;
  readonly targets: TargetAssigner;
  readonly arrival: ArrivalBehavior;
  readonly overlap: OverlapResolver | null;
  readonly congestion: CongestionModel | null;
  /** The components that may save a state of their own, in a fixed order. */
  readonly components: readonly CrowdLifecycle[];
}

export interface SimulationProgress {
  readonly tick: number;
  readonly hashCellSize: number;
}

export function saveSimulation(parts: SimulationParts, { tick, hashCellSize }: SimulationProgress): Uint8Array {
  const { nav, store, guidance, congestion, components } = parts;
  if (!guidance.saveState || !guidance.loadState) {
    throw new SnapshotError('the guidance cannot save its state');
  }
  if (congestion && (!congestion.saveState || !congestion.loadState)) {
    throw new SnapshotError('the congestion model cannot save its state');
  }
  const writer = new SnapshotWriter();
  writer.string(configurationFingerprint(parts));
  writer.numbers([nav.width, nav.height, nav.sectorSize]);
  writer.number(tick);
  writer.number(hashCellSize);
  store.saveState(writer);
  congestion?.saveState?.(writer);
  writer.number(gridCostHash(nav));
  guidance.saveState(writer);
  for (const component of components) {
    component.saveState?.(writer);
  }
  return writer.finish();
}

export function loadSimulation(parts: SimulationParts, snapshot: Uint8Array): SimulationProgress {
  const { nav, store, guidance, congestion, components } = parts;
  if (!guidance.loadState) {
    throw new SnapshotError('the guidance cannot load a state');
  }
  if (congestion && !congestion.loadState) {
    throw new SnapshotError('the congestion model cannot load a state');
  }
  const reader = new SnapshotReader(snapshot);
  reader.expect('configuration', configurationFingerprint(parts), reader.string());
  const [width, height, sectorSize] = reader.numbers();
  reader.expect('map width', nav.width, width!);
  reader.expect('map height', nav.height, height!);
  reader.expect('sector size', nav.sectorSize, sectorSize!);
  const tick = reader.number();
  const hashCellSize = positive('hashCellSize', reader.number());
  store.loadState(reader);
  congestion?.loadState?.(reader);
  reader.expect('terrain', gridCostHash(nav), reader.number());
  guidance.loadState(reader);
  for (const component of components) {
    component.loadState?.(reader);
  }
  reader.assertEnd();
  return { tick, hashCellSize };
}

function configurationFingerprint(parts: SimulationParts): string {
  const { timestep, math, tuning, grid } = parts;
  return JSON.stringify({
    timestep,
    math,
    neighborRadius: tuning.neighborRadius,
    maxNeighbors: tuning.maxNeighbors,
    arrivalRadius: tuning.arrivalRadius,
    arrivalChainGap: tuning.arrivalChainGap,
    stuckDistance: tuning.stuckDistance,
    stuckTime: tuning.stuckTime,
    guidance: componentFingerprint(parts.guidance),
    preferredModifiers: parts.modifiers.map(componentFingerprint),
    solver: componentFingerprint(parts.solver),
    targets: componentFingerprint(parts.targets),
    arrival: componentFingerprint(parts.arrival),
    overlap: componentFingerprint(parts.overlap),
    congestion: componentFingerprint(parts.congestion),
    portalCosts: grid.getPortalCosts() === 'terrain' ? 'terrain' : undefined,
  });
}

function gridCostHash(nav: GridNavigation): number {
  let h = 0x811c9dc5;
  for (let se = 0; se < nav.height; se++) {
    for (let ne = 0; ne < nav.width; ne++) {
      h = Math.imul(h ^ nav.cost(ne, se), 0x01000193);
    }
  }
  return h >>> 0;
}

interface SectorCosts {
  readonly id: SectorId;
  readonly costField: CostField;
  readonly version: number;
  readonly costs: Uint8Array;
}

export function captureSectorCosts(grid: Grid): SectorCosts[] {
  return grid.getSectors().map(sector => {
    const costField = sector.getCostField();
    return { id: sector.getId(), costField, version: costField.getVersion(), costs: costField.getCosts().slice() };
  });
}

export function restoreSectorCosts(grid: Grid, sectorCosts: readonly SectorCosts[]): void {
  for (const { id, costField, version, costs } of sectorCosts) {
    if (costField.getVersion() !== version) {
      costField.setCosts(costs);
      grid.refreshPortalCosts([id]);
    }
  }
}
