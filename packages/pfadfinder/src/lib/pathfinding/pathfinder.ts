import { COST_IMPASSABLE } from '../../shared/constants.js';
import { tileToIndex, xyToIndex } from '../../shared/coordinates.js';
import type { GridId, Path, PathRequest, TileDelta } from '../../shared/types.js';
import { assertWholeCell } from '../../shared/validation.js';
import type { IntegrationField } from '../core/integration-field.js';
import { Integrator, type IntegratorOptions } from '../core/integrator.js';
import type { Grid } from '../graph/grid.js';
import { COST_PER_CELL, type Portal } from '../graph/portal.js';
import type { Sector } from '../graph/sector.js';
import { FlowRoute, type FlowStep } from './flow-route.js';
import { pathNotFound, pathOutOfBounds } from './path-result.js';
import { type PortalLegCosts, portalAStar } from './portal-graph.js';

/**
 * Options for a `Pathfinder`: bounds for the fields it caches over all its
 * grids (see `IntegratorOptions`). Without them the cache grows with the
 * portals the routes pass, as in 2.0.
 */
export type PathfinderOptions = IntegratorOptions;

interface SectorCell {
  readonly sector: Sector;
  readonly cell: TileDelta;
}

/**
 * Pathfinder — main interface for flow-field pathfinding.
 * Two-stage: Portal A* (high-level) + Flow Fields (low-level).
 *
 * Multi-sector pathfinding follows openage's approach:
 * - Portal A* finds the high-level path through sectors, starting/ending
 *   only at portals reachable from the start/target inside their sector.
 * - Flow fields are built per-sector, chained through portals:
 *   - Target sector: full LOS integration toward the goal.
 *   - Transit and start sectors: cost-only integration (no LOS) from the
 *     portal that leads towards the target.
 *   Only the target sector gets LOS (los_depth = 1).
 * - Waypoints come from walking those flow fields cell by cell in global
 *   coordinates, so every segment stays on passable cells.
 *
 * `getFlowRoute()` hands out the chained fields themselves (`FlowRoute`),
 * so a whole group can steer along one route; `getPath()` walks it once.
 */
export class Pathfinder {
  private readonly grids: Map<GridId, Grid> = new Map();
  private readonly integrator: Integrator;

  constructor(options: PathfinderOptions = {}) {
    this.integrator = new Integrator(options);
  }

  addGrid(grid: Grid): void {
    this.grids.set(grid.getId(), grid);
  }

  getGrid(id: GridId): Grid | undefined {
    return this.grids.get(id);
  }

  /** Portal fields cached for reuse across requests, e.g. for a debug view. */
  getCachedFieldCount(): number {
    return this.integrator.getCachedFieldCount();
  }

  /** Target fields cached for reuse across requests (see `getCachedFieldCount()`). */
  getCachedTargetFieldCount(): number {
    return this.integrator.getCachedTargetFieldCount();
  }

  /**
   * Main entry point. Computes a path from start to target. Throws a
   * `RangeError` when start or target has a fractional coordinate.
   */
  getPath(request: PathRequest): Path {
    const route = this.planRoute(request);
    return route instanceof FlowRoute ? route.walk(request.start) : route;
  }

  /**
   * The flow fields from start to target as a route units can follow cell
   * by cell (`FlowRoute.next()`); `null` when no path exists or a point is
   * out of bounds. Throws like `getPath()`.
   */
  getFlowRoute(request: PathRequest): FlowRoute | null {
    const route = this.planRoute(request);
    return route instanceof FlowRoute ? route : null;
  }

  /** The route for a request, or the failed `Path` that explains why there is none. */
  private planRoute(request: PathRequest): FlowRoute | Path {
    assertWholeCell('start', request.start);
    assertWholeCell('target', request.target);
    const grid = this.grids.get(request.gridId);
    if (!grid) {
      return pathNotFound();
    }

    const start = this.sectorCellAt(grid, request.start);
    const target = this.sectorCellAt(grid, request.target);
    if (!start || !target) {
      return pathOutOfBounds();
    }

    const targetCostField = target.sector.getCostField();
    const targetCostIdx = tileToIndex(target.cell, targetCostField.getSize());
    if (targetCostField.getCost(targetCostIdx) === COST_IMPASSABLE) {
      return pathNotFound();
    }

    // Same sector and connected inside it → single flow field. A sector
    // split by a wall falls through to the portal route instead.
    if (
      start.sector.getId() === target.sector.getId() &&
      this.reachableFrom(start.sector, start.cell.ne, start.cell.se)(targetCostIdx)
    ) {
      return this.getPathSingleSector(grid, target, request);
    }

    // Multi-sector: portal A* + flow fields
    return this.getPathMultiSector(grid, start, target, request);
  }

  private getPathSingleSector(grid: Grid, { sector, cell }: SectorCell, request: PathRequest): FlowRoute {
    // single sector: use LOS for best path quality
    const { flowField } = this.integrator.getTargetShared(sector.getCostField(), cell);

    return new FlowRoute(grid, [{ sector, flowField }], request.target);
  }

  private getPathMultiSector(
    grid: Grid,
    start: SectorCell,
    target: SectorCell,
    request: PathRequest,
  ): FlowRoute | Path {
    // Only portals on the start's / target's side of any wall inside
    // their sector are valid ends of the portal route.
    const startPortals = this.portalsReachableFrom(start.sector, start.cell.ne, start.cell.se);
    const targetPortals = this.portalsReachableFrom(target.sector, target.cell.ne, target.cell.se);

    // Portal A* search — target position as GLOBAL tile coords so the
    // heuristic compares portals across sectors in one coordinate system.
    const { found, portals } = portalAStar(
      grid,
      startPortals,
      targetPortals,
      grid.getPortalMap(),
      request.target,
      start.sector.getId(),
      request.start,
      grid.getPortalCosts() === 'terrain' ? this.terrainLegCosts(start, target, request) : undefined,
    );

    // A partial route ends short of the target, so it cannot be walked to it.
    if (!found || portals.length === 0) {
      return pathNotFound();
    }

    const routeSectors = this.sectorsThrough(grid, start.sector, portals);
    if (!routeSectors) {
      return pathNotFound();
    }
    return new FlowRoute(grid, this.flowStepsThrough(routeSectors, portals, target), request.target);
  }

  private terrainLegCosts(start: SectorCell, target: SectorCell, { firstLegCosts }: PathRequest): PortalLegCosts {
    const costAtPortal =
      ({ sector }: SectorCell, field: IntegrationField) =>
      (portal: Portal): number =>
        field.getCost(tileToIndex(portal.getEntryCenter(sector.getId()), field.getSize())) * COST_PER_CELL;
    const targetField = this.integrator.getTargetShared(target.sector.getCostField(), target.cell).integrationField;
    const portalToTarget = costAtPortal(target, targetField);
    if (firstLegCosts === 'distance') {
      return { portalToTarget };
    }
    const startField = this.integrator.integrate(start.sector.getCostField(), start.cell, false);
    return { startToPortal: costAtPortal(start, startField), portalToTarget };
  }

  /**
   * Sectors along the route: the one at index i is the sector we leave
   * through portals[i]; the last entry is the target sector.
   */
  private sectorsThrough(grid: Grid, startSector: Sector, portals: readonly Portal[]): Sector[] | null {
    const routeSectors = [startSector];
    let current = startSector;
    for (const portal of portals) {
      const next = grid.getSector(portal.getExitSector(current.getId()));
      if (!next) {
        return null;
      }
      routeSectors.push(next);
      current = next;
    }
    return routeSectors;
  }

  private flowStepsThrough(
    routeSectors: readonly Sector[],
    portals: readonly Portal[],
    target: SectorCell,
  ): FlowStep[] {
    // --- Target sector: LOS integration toward the goal ---
    // (los_depth = 1: only the target sector gets LOS)
    const { flowField: targetFlow, integrationField: targetIntegration } = this.integrator.getTargetShared(
      target.sector.getCostField(),
      target.cell,
    );

    // --- Remaining sectors, back to front: each integrates from the
    // portal leading towards the target, chained through portal fields. ---
    const steps: FlowStep[] = new Array(routeSectors.length);
    steps[portals.length] = { sector: target.sector, flowField: targetFlow };

    let nextIntegration: IntegrationField = targetIntegration;
    for (let i = portals.length - 1; i >= 0; i--) {
      const sector = routeSectors[i]!;
      const portal = portals[i]!;
      const nextSectorId = routeSectors[i + 1]!.getId();

      // No LOS outside the target sector, and the route only reads its
      // fields: take the cached ones as they are instead of copies.
      const { flowField, integrationField } = this.integrator.getPortalShared(
        sector.getCostField(),
        nextIntegration,
        nextSectorId,
        portal,
        portal.getEntryCenter(sector.getId()),
      );

      steps[i] = { sector, flowField };
      nextIntegration = integrationField;
    }

    return steps;
  }

  /**
   * Test for the cells reachable from a local cell inside the sector (over
   * 4-connected passable cells): those in its area. A start on an impassable
   * cell reaches itself and the areas of the passable cells next to it.
   */
  private reachableFrom(sector: Sector, localNe: number, localSe: number): (idx: number) => boolean {
    const size = sector.getCostField().getSize();
    const areas = sector.getAreas();
    const startIdx = xyToIndex(localNe, localSe, size);
    const area = areas[startIdx]!;
    if (area !== 0) {
      return idx => areas[idx] === area;
    }

    const around = new Set<number>();
    if (localNe > 0) {
      around.add(areas[startIdx - 1]!);
    }
    if (localNe < size - 1) {
      around.add(areas[startIdx + 1]!);
    }
    if (localSe > 0) {
      around.add(areas[startIdx - size]!);
    }
    if (localSe < size - 1) {
      around.add(areas[startIdx + size]!);
    }
    around.delete(0);
    return idx => idx === startIdx || around.has(areas[idx]!);
  }

  /** Portals of the sector whose entry cells are reachable from a local cell. */
  private portalsReachableFrom(sector: Sector, localNe: number, localSe: number): Portal[] {
    const size = sector.getCostField().getSize();
    const reachable = this.reachableFrom(sector, localNe, localSe);

    return sector.getPortals().filter(portal => {
      const start = portal.getEntryStart(sector.getId());
      const end = portal.getEntryEnd(sector.getId());
      for (let y = start.se; y <= end.se; y++) {
        for (let x = start.ne; x <= end.ne; x++) {
          if (reachable(xyToIndex(x, y, size))) {
            return true;
          }
        }
      }
      return false;
    });
  }

  private sectorCellAt(grid: Grid, { ne, se }: TileDelta): SectorCell | null {
    const sector = grid.getSectorAt(ne, se);
    if (!sector) {
      return null;
    }
    const { localNe, localSe } = grid.globalToLocal(ne, se);
    return { sector, cell: { ne: localNe, se: localSe } };
  }
}
