import { tileEuclidean } from '../../shared/coordinates.js';
import type { PortalId, SectorId, TileDelta } from '../../shared/types.js';
import type { Grid } from '../graph/grid.js';
import { type Portal, portalDistanceCost } from '../graph/portal.js';
import { type HeapEntry, IntrusiveHeap } from '../internal/binary-heap.js';

export interface PortalStarResult {
  readonly found: boolean;
  readonly portals: Portal[];
  readonly partial: boolean;
}

/**
 * Node in the portal graph A* search.
 * Represents a portal with accumulated cost and heuristic.
 */
export class PortalNode {
  readonly portal: Portal;
  /** @deprecated Always unset: the search keeps its state in `search`. */
  entrySector: SectorId | undefined;
  /** @deprecated Always unset: the search keeps its state in `search`. */
  futureCost = 0;
  /** @deprecated Always unset: the search keeps its state in `search`. */
  currentCost = 0;
  /** @deprecated Always unset: the search keeps its state in `search`. */
  heuristicCost = 0;
  /** @deprecated Always unset: the search keeps its state in `search`. */
  wasBest = false;
  /** @deprecated Always unset: the search keeps its state in `search`. */
  prevPortal: PortalNode | undefined;
  /** The node map `initExits()` was given; exits are limited to its nodes. */
  private nodeMap: ReadonlyMap<PortalId, PortalNode> | undefined;
  /** This node's state in the running `portalAStar()`; unset between searches. */
  search: PortalSearchNode | undefined;

  constructor(portal: Portal);
  /** @deprecated Use `new PortalNode(portal)`; the search keeps its state in `search`. */
  constructor(
    portal: Portal,
    entrySector: SectorId,
    prev: PortalNode | undefined,
    pastCost: number,
    heuristicCost: number,
  );
  constructor(portal: Portal, entrySector?: SectorId, prev?: PortalNode, pastCost?: number, heuristicCost?: number) {
    this.portal = portal;
    this.entrySector = entrySector;
    this.prevPortal = prev;
    if (pastCost !== undefined && heuristicCost !== undefined) {
      this.currentCost = pastCost;
      this.heuristicCost = heuristicCost;
      this.futureCost = pastCost + heuristicCost;
    }
  }

  /**
   * Cost to each exit, per side of this portal: two portals between
   * the same two sectors are exits of each other on both sides, at different
   * distances. Lists the exits that have a node in the map given to
   * `initExits()`, none before.
   *
   * Built on every read from the sector exit tables (`Sector.connectExits()`),
   * which hold the exits once per sector for all its portals; A* reads those
   * tables directly. Meant for inspection, e.g. a debug view.
   */
  get exits(): Map<SectorId, Map<PortalId, number>> {
    const exits = new Map<SectorId, Map<PortalId, number>>();
    if (this.nodeMap) {
      for (const sector of [this.portal.getSector0(), this.portal.getSector1()]) {
        exits.set(sector, this.getExits(sector));
      }
    }
    return exits;
  }

  /**
   * Limit the exits to portals with a node in `nodeMap`. The exits and their
   * costs themselves come from the sectors (`Sector.connectExits()`).
   */
  initExits(nodeMap: Map<PortalId, PortalNode>): void {
    this.nodeMap = nodeMap;
  }

  /**
   * The node map exits are limited to (see `initExits()`), `undefined` before.
   *
   * @internal
   */
  getExitNodes(): ReadonlyMap<PortalId, PortalNode> | undefined {
    return this.nodeMap;
  }

  /**
   * Get exits for a specific sector.
   */
  getExits(sectorId: SectorId): Map<PortalId, number> {
    const result = new Map<PortalId, number>();
    const nodeMap = this.nodeMap;
    const row = this.portal.getExitRow(sectorId);
    if (!nodeMap || row < 0) {
      return result;
    }
    const { portals, costs } = this.portal.getExitTable(sectorId);
    for (let j = 0, at = row * portals.length; j < portals.length; j++, at++) {
      const id = portals[j]!.getId();
      if (costs[at] !== 0 && nodeMap.has(id)) {
        result.set(id, costs[at]! - 1);
      }
    }
    return result;
  }

  /**
   * Backtrace from this node to the start, collecting portals.
   *
   * @deprecated Use `portals` of the `portalAStar()` result.
   */
  generateBacktrace(): Portal[] {
    const path: Portal[] = [];
    let node: PortalNode | undefined = this;
    while (node) {
      path.unshift(node.portal);
      node = node.prevPortal;
    }
    return path;
  }

  static distanceCost(a: TileDelta, b: TileDelta): number {
    return portalDistanceCost(a, b);
  }

  static heuristicCost(a: TileDelta, b: TileDelta): number {
    return Math.round(tileEuclidean(a, b) * 10);
  }

  /**
   * Convert sector-local coordinates to global tile coordinates.
   */
  static localToGlobal(grid: Grid, sectorId: SectorId, localNe: number, localSe: number): TileDelta {
    const sectorSize = grid.getSectorSize();
    const sectorPos = grid.getSectorPosition(sectorId);
    return { ne: sectorPos.x * sectorSize + localNe, se: sectorPos.y * sectorSize + localSe };
  }
}

/** State of one portal during a `portalAStar()` run; `priority` is its f-cost. */
export interface PortalSearchNode extends HeapEntry {
  portalNode: PortalNode;
  entrySector: SectorId;
  currentCost: number;
  heuristicCost: number;
  prev: PortalSearchNode | undefined;
  /** Popped from the open set: its cost is final and it is not visited again. */
  closed: boolean;
}

/** The portals from the search's start to this node. */
function backtrace(end: PortalSearchNode): Portal[] {
  const portals: Portal[] = [];
  for (let node: PortalSearchNode | undefined = end; node; node = node.prev) {
    portals.push(node.portalNode.portal);
  }
  return portals.reverse();
}

/**
 * Costs of the walks before the first and after the last portal, in the unit
 * of the exit tables. Without `startToPortal`, the first one counts as distance.
 */
export interface PortalLegCosts {
  startToPortal?(portal: Portal): number;
  portalToTarget(portal: Portal): number;
}

/**
 * A* search on the portal graph.
 * Finds the shortest sequence of portals from start portals to target portals.
 *
 * Uses the pre-initialized PortalNode objects from nodeMap (which have exits
 * populated by initExits). Search state (cost, prev, entrySector) lives in
 * lightweight objects that a node only refers to while the search runs, so
 * no per-search lookup table is needed and the nodes keep nothing afterwards.
 *
 * Without `legCosts`, the first and the last leg count as distance.
 */
export function portalAStar(
  grid: Grid,
  startPortals: Portal[],
  targetPortals: Portal[],
  nodeMap: Map<PortalId, PortalNode>,
  targetPosGlobal: TileDelta,
  startSectorId: SectorId,
  startPosGlobal?: TileDelta,
  legCosts?: PortalLegCosts,
): PortalStarResult {
  if (startPortals.length === 0 || targetPortals.length === 0) {
    return { found: false, portals: [], partial: false };
  }

  const search = new PortalSearch(grid, nodeMap, targetPosGlobal, new Set(targetPortals.map(p => p.getId())), legCosts);
  try {
    for (const startPortal of startPortals) {
      search.addStart(startPortal, startSectorId, startPosGlobal);
    }
    // A start portal can be a target portal too (start and target sectors are
    // neighbors); it is found like any other node once popped, so the best of
    // several such portals wins, not the first one listed.
    return search.run();
  } finally {
    search.release();
  }
}

/**
 * Whether reaching `node` with `entrySector` crosses a start portal that the
 * search has not crossed internally yet. That represents genuinely crossing
 * the portal — a different traversal state than "haven't moved yet" — so it
 * must adopt the new path's cost, not silently keep its stale 0-cost/priority.
 */
function crossesUncrossedStart(node: PortalSearchNode, entrySector: SectorId): boolean {
  return node.prev === undefined && node.entrySector !== entrySector;
}

class PortalSearch {
  private readonly nodeMap: Map<PortalId, PortalNode>;
  private readonly targetPosGlobal: TileDelta;
  private readonly targetIds: ReadonlySet<PortalId>;
  private readonly legCosts: PortalLegCosts | undefined;
  private readonly grid: Grid;
  private readonly sectorSize: number;
  private readonly openSet = new IntrusiveHeap<PortalSearchNode>();
  private readonly reached: PortalNode[] = [];
  /** Closest node to the target, for the partial-path fallback. */
  private closestNode: PortalSearchNode | undefined;

  constructor(
    grid: Grid,
    nodeMap: Map<PortalId, PortalNode>,
    targetPosGlobal: TileDelta,
    targetIds: ReadonlySet<PortalId>,
    legCosts: PortalLegCosts | undefined,
  ) {
    this.nodeMap = nodeMap;
    this.targetPosGlobal = targetPosGlobal;
    this.targetIds = targetIds;
    this.legCosts = legCosts;
    this.grid = grid;
    this.sectorSize = grid.getSectorSize();
  }

  addStart(startPortal: Portal, startSectorId: SectorId, startPosGlobal: TileDelta | undefined): void {
    const portalNode = this.nodeMap.get(startPortal.getId());
    if (!portalNode) {
      return;
    }
    // After crossing the start portal, we arrive in the exit sector
    const entrySector = startPortal.getExitSector(startSectorId);
    // the walk from the start to the portal, when the start is known
    const walkCost =
      this.legCosts?.startToPortal?.(startPortal) ??
      (startPosGlobal ? this.distanceToCenter(startPortal, entrySector, startPosGlobal) : 0);
    const heuristicCost = this.remainingCost(startPortal, entrySector);
    this.open(portalNode, entrySector, walkCost, heuristicCost, undefined);
  }

  run(): PortalStarResult {
    while (!this.openSet.isEmpty) {
      const current = this.openSet.pop()!;
      if (this.targetIds.has(current.portalNode.portal.getId())) {
        return { found: true, portals: backtrace(current), partial: false };
      }
      current.closed = true;
      this.trackClosest(current);
      this.expand(current);
    }

    // No path found — return partial path to closest node if available
    if (this.closestNode?.prev) {
      return { found: false, portals: backtrace(this.closestNode), partial: true };
    }
    return { found: false, portals: [], partial: false };
  }

  release(): void {
    for (const node of this.reached) {
      node.search = undefined;
    }
  }

  /**
   * Relax the exits of a node. entrySector is the sector we arrive in after
   * crossing its portal. Exits are reachable from within this sector: the
   * portals with a cost in this portal's row of the sector's exit table, in
   * table order. Like `PortalNode.getExits()`, only exits with a node in the
   * map the node's exits were initialized with count; none before `initExits()`.
   */
  private expand(current: PortalSearchNode): void {
    const portal = current.portalNode.portal;
    const exitNodes = current.portalNode.getExitNodes();
    const row = portal.getExitRow(current.entrySector);
    if (!exitNodes || row < 0) {
      return;
    }
    const { portals: exits, costs } = portal.getExitTable(current.entrySector);
    const limited = exitNodes !== this.nodeMap;
    for (let j = 0, at = row * exits.length; j < exits.length; j++, at++) {
      const stored = costs[at]!;
      if (stored === 0) {
        continue;
      }
      const exitId = exits[j]!.getId();
      if (limited && !exitNodes.has(exitId)) {
        continue;
      }
      const exitNode = this.nodeMap.get(exitId);
      if (exitNode) {
        this.relax(current, exitNode, stored - 1);
      }
    }
  }

  private relax(current: PortalSearchNode, exitNode: PortalNode, distanceCost: number): void {
    const existing = exitNode.search;
    if (existing?.closed) {
      return;
    }
    // When we exit through this portal, we arrive in the other sector.
    // We enter the exit portal from current.entrySector (where we are now),
    // and arrive in exitPortal.getExitSector(current.entrySector).
    const exitPortal = exitNode.portal;
    const entrySector = exitPortal.getExitSector(current.entrySector);
    const newCost = current.currentCost + distanceCost;

    // A node already reached at no higher cost stays as it is, unless it is
    // an uncrossed start; skip the heuristic for it.
    if (existing && newCost >= existing.currentCost && !crossesUncrossedStart(existing, entrySector)) {
      return;
    }

    const heuristicCost = this.remainingCost(exitPortal, current.entrySector);
    if (!existing) {
      this.open(exitNode, entrySector, newCost, heuristicCost, current);
      return;
    }
    existing.currentCost = newCost;
    existing.heuristicCost = heuristicCost;
    existing.prev = current;
    existing.entrySector = entrySector;
    this.openSet.update(existing, newCost + heuristicCost);
    this.trackClosest(existing);
  }

  private open(
    portalNode: PortalNode,
    entrySector: SectorId,
    currentCost: number,
    heuristicCost: number,
    prev: PortalSearchNode | undefined,
  ): void {
    const node: PortalSearchNode = {
      portalNode,
      entrySector,
      currentCost,
      heuristicCost,
      priority: currentCost + heuristicCost,
      index: 0,
      prev,
      closed: false,
    };
    portalNode.search = node;
    this.reached.push(portalNode);
    this.openSet.push(node, node.priority);
    this.trackClosest(node);
  }

  private trackClosest(node: PortalSearchNode): void {
    if (!this.closestNode || node.heuristicCost < this.closestNode.heuristicCost) {
      this.closestNode = node;
    }
  }

  /** The known cost of the last leg at a target portal, otherwise the distance to the target. */
  private remainingCost(portal: Portal, sector: SectorId): number {
    return this.legCosts && this.targetIds.has(portal.getId())
      ? this.legCosts.portalToTarget(portal)
      : this.distanceToCenter(portal, sector, this.targetPosGlobal);
  }

  /**
   * Distance cost from a position to the portal's center on one side, computed
   * from numbers: PortalNode.localToGlobal() and heuristicCost() would make
   * two objects per edge. Same formula: round(euclidean × 10).
   */
  private distanceToCenter(portal: Portal, sector: SectorId, position: TileDelta): number {
    const { x, y } = this.grid.getSectorPosition(sector);
    const ne = x * this.sectorSize + portal.getEntryCenterNe(sector);
    const se = y * this.sectorSize + portal.getEntryCenterSe(sector);
    const dNe = ne - position.ne;
    const dSe = se - position.se;
    return Math.round(Math.sqrt(dNe * dNe + dSe * dSe) * 10);
  }
}
