import {
  type GridId,
  type PortalCosts,
  PortalDirection,
  type PortalId,
  type SectorId,
  type Size2s,
  type Vector2s,
} from '../../shared/types.js';
import { assertCost, assertInteger } from '../../shared/validation.js';
import { PortalNode } from '../pathfinding/portal-graph.js';
import type { Portal } from './portal.js';
import type { Sector } from './sector.js';

interface SectorEdge {
  readonly sector: Sector;
  readonly other: Sector;
  readonly direction: PortalDirection;
}

export interface GridOptions {
  readonly portalCosts?: PortalCosts;
}

/**
 * Grid — top-level structure containing sectors and managing portals.
 * Each grid can have a different sector size.
 */
export class Grid {
  private readonly id: GridId;
  private readonly size: Size2s;
  private readonly sectorSize: number;
  private readonly portalCosts: PortalCosts;
  private readonly sectors: Sector[] = [];
  private readonly portalNodes: Map<PortalId, PortalNode> = new Map();
  /**
   * Whether the portal graph was built for every portal (`initPortalNodes()`
   * or a full `rebuildPortalNodes()`); until then, a rebuild limited to some
   * sectors would leave the nodes of all others missing.
   */
  private portalGraphBuilt = false;
  private nextPortalId: PortalId = 0;
  /** The single source of new portal ids for initPortals and rebuildPortals. */
  private readonly allocatePortalId = (): PortalId => this.nextPortalId++;

  constructor(id: GridId, size: Size2s, sectorSize: number, options?: GridOptions);
  constructor(id: GridId, size: Size2s, sectors: Sector[], options?: GridOptions);
  constructor(id: GridId, size: Size2s, param: number | Sector[], { portalCosts = 'distance' }: GridOptions = {}) {
    this.id = id;
    this.size = size;
    this.portalCosts = portalCosts;

    if (typeof param === 'number') {
      this.sectorSize = param;
    } else {
      this.sectors = param;
      this.sectorSize = param[0]?.getCostField().getSize() ?? 10;
      param.forEach((sector, index) => {
        this.assertRowMajor(sector, index);
      });
      // Sectors may come with portals already; new ids must not reuse theirs.
      for (const sector of param) {
        for (const portal of sector.getPortals()) {
          this.nextPortalId = Math.max(this.nextPortalId, portal.getId() + 1);
        }
      }
    }
  }

  getId(): GridId {
    return this.id;
  }

  getSize(): Size2s {
    return this.size;
  }

  getSectorSize(): number {
    return this.sectorSize;
  }

  getPortalCosts(): PortalCosts {
    return this.portalCosts;
  }

  getSector(x: number, y: number): Sector | undefined;
  getSector(id: SectorId): Sector | undefined;
  getSector(a: number, b?: number): Sector | undefined {
    if (b !== undefined) {
      const idx = a + b * this.size.width;
      return this.sectors[idx];
    }
    // Ids are normally the sector's index (row-major); only a grid whose
    // sectors have ids of their own needs the search.
    const sector = this.sectors[a];
    return sector?.getId() === a ? sector : this.sectors.find(s => s.getId() === a);
  }

  /**
   * Return the (x, y) sector-grid position of a sector by id. For an id
   * without a sector, the position of that index: id = x + y * width.
   */
  getSectorPosition(sectorId: SectorId): Vector2s {
    return this.getSector(sectorId)?.getPosition() ?? this.positionOfIndex(sectorId);
  }

  private positionOfIndex(index: number): Vector2s {
    return { x: index % this.size.width, y: Math.floor(index / this.size.width) };
  }

  private assertRowMajor(sector: Sector, index: number): void {
    const { x, y } = sector.getPosition();
    const expected = this.positionOfIndex(index);
    if (x !== expected.x || y !== expected.y) {
      throw new RangeError(
        `sectors must be added row by row: expected position ${expected.x},${expected.y}, got ${x},${y}`,
      );
    }
  }

  getSectors(): Sector[] {
    return this.sectors;
  }

  addSector(sector: Sector): void {
    this.assertRowMajor(sector, this.sectors.length);
    this.sectors.push(sector);
  }

  /**
   * Re-derive portals after cost fields changed, restricted to the edges of
   * the dirty sectors. A portal survives when it spans the same range as
   * before (`Portal.matches`); edges outside the rebuild set are left
   * untouched, including their cached exits.
   *
   * Returns every sector whose portal list changed (including the dirty
   * sectors); their exits are flood-filled fresh. Hand them to
   * `rebuildPortalNodes()` afterwards to sync the portal graph.
   */
  rebuildPortals(dirtySectors: Sector[]): Set<SectorId> {
    const changed = new Set<SectorId>(dirtySectors.map(s => s.getId()));

    for (const edge of this.edgesTouching(dirtySectors)) {
      this.rebuildEdgePortals(edge, changed);
    }

    for (const id of changed) {
      this.getSector(id)?.connectExits(this.portalCosts);
    }

    return changed;
  }

  refreshPortalCosts(sectorIds: Iterable<SectorId>): void {
    if (this.portalCosts !== 'terrain') {
      return;
    }
    for (const id of sectorIds) {
      this.getSector(id)?.connectExits(this.portalCosts);
    }
  }

  private edgeFrom(x: number, y: number, direction: PortalDirection): SectorEdge | undefined {
    const northSouth = direction === PortalDirection.NORTH_SOUTH;
    const position = northSouth ? y : x;
    const lastPosition = (northSouth ? this.size.height : this.size.width) - 1;
    if (position < 0 || position >= lastPosition) {
      return undefined;
    }
    const sector = this.getSector(x, y);
    const other = northSouth ? this.getSector(x, y + 1) : this.getSector(x + 1, y);
    return sector && other ? { sector, other, direction } : undefined;
  }

  /**
   * Every edge with at least one dirty endpoint, deduplicated. The
   * lower/left sector of each edge identifies it.
   */
  private edgesTouching(dirtySectors: readonly Sector[]): Iterable<SectorEdge> {
    const edges = new Map<string, SectorEdge>();
    for (const dirtySector of dirtySectors) {
      const { x, y } = dirtySector.getPosition();
      const candidates = [
        this.edgeFrom(x, y, PortalDirection.NORTH_SOUTH),
        this.edgeFrom(x, y - 1, PortalDirection.NORTH_SOUTH),
        this.edgeFrom(x, y, PortalDirection.EAST_WEST),
        this.edgeFrom(x - 1, y, PortalDirection.EAST_WEST),
      ];
      for (const edge of candidates) {
        if (edge) {
          edges.set(`${edge.sector.getId()}:${edge.direction}`, edge);
        }
      }
    }
    return edges.values();
  }

  private rebuildEdgePortals({ sector, other, direction }: SectorEdge, changed: Set<SectorId>): void {
    const oldPortals = sector
      .getPortals()
      .filter(p => this.isEdgePortal(p.getSector0(), p.getSector1(), sector.getId(), other.getId()));

    // Ranges an old portal already spans keep that portal (identity and
    // exits); only new ranges take an id. Vanished ones are dropped below.
    const survivors = sector.findPortals(other, direction, this.allocatePortalId, oldPortals);
    const dropped = oldPortals.filter(p => !survivors.includes(p));

    for (const side of [sector, other]) {
      const added = survivors.filter(p => !side.getPortals().includes(p));
      for (const portal of dropped) {
        side.removePortal(portal);
      }
      for (const portal of added) {
        side.addPortal(portal);
      }
      if (dropped.length > 0 || added.length > 0) {
        changed.add(side.getId());
      }
    }
  }

  /** True when the portal links exactly this pair of sectors. */
  private isEdgePortal(s0: SectorId, s1: SectorId, a: SectorId, b: SectorId): boolean {
    return (s0 === a && s1 === b) || (s0 === b && s1 === a);
  }

  /**
   * Sync portal graph nodes after `rebuildPortals()`. Nodes of dropped
   * portals are evicted, new portals get fresh nodes, and exit costs are
   * recomputed. Cheaper than `initPortalNodes()` because nodes of surviving
   * portals keep their identity.
   *
   * Pass the sectors `rebuildPortals()` returned to refresh only the nodes
   * of their portals: a node's exits lie in its portal's two sectors, so
   * nodes of other portals stay as they are. Without them, or while the
   * portal graph was never built (no `initPortalNodes()`), every node is
   * refreshed.
   */
  rebuildPortalNodes(changedSectors?: ReadonlySet<SectorId>): void {
    if (changedSectors?.size === 0) {
      return;
    }
    const only = this.portalGraphBuilt ? changedSectors : undefined;
    const sectors = only ? [...only].map(id => this.getSector(id)).filter(s => s !== undefined) : this.sectors;

    const live = this.ensurePortalNodes(sectors);
    this.evictPortalNodes(live, only);
    for (const node of live.values()) {
      node.initExits(this.portalNodes);
    }
    this.portalGraphBuilt = true;
  }

  private ensurePortalNodes(sectors: readonly Sector[]): Map<PortalId, PortalNode> {
    const nodes = new Map<PortalId, PortalNode>();
    for (const sector of sectors) {
      for (const portal of sector.getPortals()) {
        const id = portal.getId();
        const node = this.portalNodes.get(id) ?? new PortalNode(portal);
        this.portalNodes.set(id, node);
        nodes.set(id, node);
      }
    }
    return nodes;
  }

  private evictPortalNodes(live: ReadonlyMap<PortalId, PortalNode>, only?: ReadonlySet<SectorId>): void {
    // A dropped portal was removed from both its sectors, and
    // rebuildPortals() reports both as changed.
    const touched = ({ portal }: PortalNode): boolean =>
      !only || only.has(portal.getSector0()) || only.has(portal.getSector1());

    for (const [id, node] of this.portalNodes) {
      if (!live.has(id) && touched(node)) {
        this.portalNodes.delete(id);
      }
    }
  }

  /**
   * Initialize portals between all adjacent sectors.
   * Must be called after all sector cost fields are set.
   */
  initPortals(): void {
    for (let y = 0; y < this.size.height; y++) {
      for (let x = 0; x < this.size.width; x++) {
        const sector = this.getSector(x, y);
        if (!sector) {
          continue;
        }

        this.addEdgePortals(this.edgeFrom(x, y, PortalDirection.NORTH_SOUTH));
        this.addEdgePortals(this.edgeFrom(x, y, PortalDirection.EAST_WEST));
        sector.connectExits(this.portalCosts);
      }
    }
  }

  private addEdgePortals(edge: SectorEdge | undefined): void {
    if (!edge) {
      return;
    }
    const { sector, other, direction } = edge;
    for (const portal of sector.findPortals(other, direction, this.allocatePortalId)) {
      sector.addPortal(portal);
      other.addPortal(portal);
    }
  }

  /**
   * Build the portal graph nodes with exit connections and their costs.
   */
  initPortalNodes(): void {
    this.ensurePortalNodes(this.sectors);

    // Initialize exits for each node
    for (const [, node] of this.portalNodes) {
      node.initExits(this.portalNodes);
    }
    this.portalGraphBuilt = true;
  }

  /**
   * Give every portal the id a fresh build from the same costs would give it.
   * `initPortals()` numbers portals sector by sector, row by row: first the
   * edge to the sector below, then the edge to the right, each along the edge
   * by position. After `updateCosts()` the portals and routes already match a
   * fresh build, but ids do not: new portals take the next free id and
   * survivors keep theirs. Call this when the ids themselves must not depend
   * on the update history, e.g. before hashing or saving state that holds
   * portal ids. Not needed for the routes, which do not depend on ids.
   *
   * Portal nodes keep their identity under the new ids, in the order
   * `initPortalNodes()` would add them; nodes of portals no longer in a sector
   * are dropped. New portals continue after the last id. Portals of sectors
   * shared with another grid change for that grid too.
   *
   * Returns the ids that changed, old → new. O(portals).
   */
  renumberPortals(): Map<PortalId, PortalId> {
    const order = this.portalsInBuildOrder();
    const changed = new Map<PortalId, PortalId>();
    for (const [id, portal] of order.entries()) {
      if (portal.getId() !== id) {
        changed.set(portal.getId(), id);
        portal.setId(id);
      }
    }
    this.nextPortalId = order.length;
    this.rekeyPortalNodes();
    return changed;
  }

  private portalsInBuildOrder(): Portal[] {
    // A sector lists its portals in edge order (see Sector.getPortals()):
    // those it numbers itself lie on its bottom and right edge, in the
    // order initPortals() finds them.
    const numberedByOwnSector = this.sectors.flatMap(sector =>
      sector.getPortals().filter(portal => portal.getSector0() === sector.getId()),
    );
    // includes portals initPortals() would not make, e.g. ones added by hand
    const allPortals = this.sectors.flatMap(sector => sector.getPortals());
    return [...new Set([...numberedByOwnSector, ...allPortals])];
  }

  private rekeyPortalNodes(): void {
    const nodes = new Map<Portal, PortalNode>();
    for (const node of this.portalNodes.values()) {
      nodes.set(node.portal, node);
    }
    // Refilled in place: the nodes refer to this map (PortalNode.initExits()).
    this.portalNodes.clear();
    for (const portal of this.sectors.flatMap(sector => sector.getPortals())) {
      const node = nodes.get(portal);
      if (node) {
        this.portalNodes.set(portal.getId(), node);
      }
    }
  }

  getPortalMap(): Map<PortalId, PortalNode> {
    return this.portalNodes;
  }

  /**
   * Convert global tile coordinates to sector-local coordinates.
   */
  globalToLocal(
    globalNe: number,
    globalSe: number,
  ): { sectorX: number; sectorY: number; localNe: number; localSe: number } {
    const sectorX = Math.floor(globalNe / this.sectorSize);
    const sectorY = Math.floor(globalSe / this.sectorSize);
    const localNe = globalNe % this.sectorSize;
    const localSe = globalSe % this.sectorSize;
    return { sectorX, sectorY, localNe, localSe };
  }

  /**
   * Get the sector containing a global tile coordinate.
   */
  getSectorAt(globalNe: number, globalSe: number): Sector | undefined {
    const { sectorX, sectorY } = this.globalToLocal(globalNe, globalSe);
    if (sectorX < 0 || sectorX >= this.size.width || sectorY < 0 || sectorY >= this.size.height) {
      return undefined;
    }
    return this.getSector(sectorX, sectorY);
  }

  /**
   * Change cell costs at global tile coordinates (e.g. a unit stopping on a
   * tile, a tree being cut) and bring the portal graph up to date: portals
   * of the touched sectors are rebuilt, exits flood-filled fresh, the
   * portal nodes of the changed sectors refreshed, and cached fields of the
   * changed cost fields are invalidated by their version. Cells outside the
   * grid are ignored. Returns the sectors whose portals changed. Throws a
   * `RangeError` before any change when a coordinate is not an integer or a
   * cost is not an integer from 0 to 255.
   *
   * Every call costs a rebuild of the touched sectors' portals; pass the
   * changes that happen together in one call.
   */
  updateCosts(changes: readonly { readonly ne: number; readonly se: number; readonly cost: number }[]): Set<SectorId> {
    for (const { ne, se, cost } of changes) {
      assertInteger('ne', ne);
      assertInteger('se', se);
      assertCost(cost);
    }
    const dirty = new Set<Sector>();
    for (const { ne, se, cost } of changes) {
      const sector = this.getSectorAt(ne, se);
      if (!sector || ne < 0 || se < 0) {
        continue;
      }
      const { localNe, localSe } = this.globalToLocal(ne, se);
      const field = sector.getCostField();
      if (field.getCost(localNe, localSe) !== cost) {
        field.setCost(localNe, localSe, cost);
        dirty.add(sector);
      }
    }
    const changed = this.rebuildPortals([...dirty]);
    this.rebuildPortalNodes(changed);
    return changed;
  }

  /**
   * Get the total grid dimensions in cells.
   */
  getTotalCells(): Size2s {
    return {
      width: this.size.width * this.sectorSize,
      height: this.size.height * this.sectorSize,
    };
  }
}
