import { describe, expect, it } from 'vitest';
import { AgentStore } from '../src/agents.ts';
import { HoldPosition } from '../src/arrival/hold-position.ts';
import { StepAsideReturnHome } from '../src/arrival/step-aside.ts';
import { OverlapResolver } from '../src/collision/overlap.ts';
import { DensityCostModel } from '../src/congestion/density-cost.ts';
import { crowdPresets } from '../src/presets.ts';
import { FlowRouteGuidance } from '../src/guidance/flow-route.ts';
import { PathGuidance } from '../src/guidance/path.ts';
import { GuidanceStatus } from '../src/guidance/types.ts';
import { type CrowdOptions, CrowdSimulation } from '../src/simulation.ts';
import { OrcaSolver } from '../src/solvers/orca.ts';
import { SocialForceSolver } from '../src/solvers/social-force.ts';
import { SNAPSHOT_FORMAT_VERSION, SnapshotError, SnapshotReader, SnapshotWriter } from '../src/snapshot.ts';
import { PowerLawAvoidance } from '../src/steering/power-law.ts';
import { Separation } from '../src/steering/separation.ts';
import { SideRule } from '../src/steering/side-rule.ts';
import { CellCenterTargets } from '../src/targets/cell-center.ts';
import { SlotTargets } from '../src/targets/slots.ts';
import { corridorWorld, type World } from './helpers.ts';

const TERRAIN_CHANGE = [{ ne: 16, se: 10, cost: 255 }];
const TERRAIN_CHANGE_TICK = 700;

type OptionsFor = (world: World) => CrowdOptions;

const CONFIGURATIONS: Record<string, OptionsFor> = {
  'flow routes': () => ({ timestep: 1 / 20 }),
  'flow routes with congestion': () => ({ timestep: 1 / 20, congestion: new DensityCostModel() }),
  paths: world => ({ timestep: 1 / 20, guidance: new PathGuidance(world.pathfinder, 0) }),
  'paths with congestion': world => ({
    timestep: 1 / 20,
    guidance: new PathGuidance(world.pathfinder, 0),
    congestion: new DensityCostModel(),
  }),
  'strict math with congestion': () => ({ timestep: 1 / 20, congestion: new DensityCostModel(), math: 'strict' }),
  'ORCA preset': () => ({ timestep: 1 / 20, ...crowdPresets.orca() }),
};

function populate(sim: CrowdSimulation): number[] {
  let seed = 7;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const ids: number[] = [];
  for (let k = 0; k < 40; k++) {
    const east = k % 2 === 0;
    ids.push(
      sim.addAgent({
        position: { x: east ? 2 + random() * 6 : 24 + random() * 6, y: 2 + random() * 12 },
        radius: 0.35,
        maxSpeed: 1 + random(),
        group: east ? 0 : 1,
        goal: { ne: east ? 29 : 2, se: 1 + Math.floor(random() * 13) },
      }),
    );
  }
  return ids;
}

function advance(sim: CrowdSimulation, ids: readonly number[]): void {
  sim.step();
  for (const id of ids) {
    if (sim.hasArrived(id)) {
      const position = sim.getPosition(id);
      sim.setGoal(id, { ne: position.x < 16 ? 29 : 2, se: Math.floor(position.y) });
    }
  }
  if (sim.tick === TERRAIN_CHANGE_TICK) {
    sim.applyTerrain(TERRAIN_CHANGE);
  }
}

function runOriginal(optionsFor: OptionsFor, ticks: number) {
  const world = corridorWorld();
  const sim = new CrowdSimulation(world.pathfinder, 0, optionsFor(world));
  const ids = populate(sim);
  for (let t = 0; t < ticks; t++) {
    advance(sim, ids);
  }
  return { sim, ids };
}

function restoreInFreshWorld(optionsFor: OptionsFor, snapshot: Uint8Array, terrainChanged = true): CrowdSimulation {
  const world = corridorWorld();
  if (terrainChanged) {
    world.grid.updateCosts(TERRAIN_CHANGE);
  }
  return CrowdSimulation.restore(world.pathfinder, 0, optionsFor(world), snapshot);
}

describe('snapshot and restore', () => {
  for (const [name, optionsFor] of Object.entries(CONFIGURATIONS)) {
    it(`continues bit-identically with ${name}`, { timeout: 60_000 }, () => {
      const { sim: original, ids } = runOriginal(optionsFor, 1500);
      const snapshot = original.snapshot();
      const copy = restoreInFreshWorld(optionsFor, snapshot);

      expect(copy.snapshot()).toEqual(snapshot);
      expect(copy.stateHash()).toBe(original.stateHash());
      for (let t = 0; t < 600; t++) {
        advance(original, ids);
        advance(copy, ids);
        expect(copy.stateHash()).toBe(original.stateHash());
      }
      expect(copy.snapshot()).toEqual(original.snapshot());
    });
  }

  it('restores before the first tick and after removing agents', () => {
    const world = corridorWorld();
    const sim = new CrowdSimulation(world.pathfinder, 0, { timestep: 1 / 20 });
    const ids = populate(sim);
    sim.removeAgent(ids[3]!);
    const copy = CrowdSimulation.restore(corridorWorld().pathfinder, 0, { timestep: 1 / 20 }, sim.snapshot());
    expect(copy.agentCount).toBe(39);
    expect(copy.hasAgent(ids[3]!)).toBe(false);
    expect(copy.addAgent({ position: { x: 4, y: 4 }, radius: 0.3, maxSpeed: 1 })).toBe(
      sim.addAgent({ position: { x: 4, y: 4 }, radius: 0.3, maxSpeed: 1 }),
    );
    for (let t = 0; t < 100; t++) {
      sim.step();
      copy.step();
    }
    expect(copy.stateHash()).toBe(sim.stateHash());
  });

  it('rejects other options', () => {
    const { sim } = runOriginal(CONFIGURATIONS['flow routes']!, 50);
    const world = corridorWorld();
    expect(() =>
      CrowdSimulation.restore(world.pathfinder, 0, { timestep: 1 / 20, neighborRadius: 5 }, sim.snapshot()),
    ).toThrow(SnapshotError);
    expect(() =>
      CrowdSimulation.restore(
        world.pathfinder,
        0,
        { timestep: 1 / 20, guidance: new PathGuidance(world.pathfinder, 0) },
        sim.snapshot(),
      ),
    ).toThrow(/configuration/);
    expect(() =>
      CrowdSimulation.restore(
        world.pathfinder,
        0,
        { timestep: 1 / 20, guidance: new FlowRouteGuidance(world.pathfinder, 0, { lookahead: 3 }) },
        sim.snapshot(),
      ),
    ).toThrow(/configuration/);
  });

  it('names every built-in component independently of its class name', () => {
    const { pathfinder } = corridorWorld();
    const kinds = [
      new FlowRouteGuidance(pathfinder, 0),
      new PathGuidance(pathfinder, 0),
      new SocialForceSolver(),
      new OrcaSolver(),
      new SideRule(),
      new PowerLawAvoidance(),
      new Separation(),
      new CellCenterTargets(),
      new SlotTargets(),
      new HoldPosition(),
      new StepAsideReturnHome(),
      new OverlapResolver(),
      new DensityCostModel(),
    ].map(component => component.kind);
    expect(kinds).toEqual([
      'FlowRouteGuidance',
      'PathGuidance',
      'SocialForceSolver',
      'OrcaSolver',
      'SideRule',
      'PowerLawAvoidance',
      'Separation',
      'CellCenterTargets',
      'SlotTargets',
      'HoldPosition',
      'StepAsideReturnHome',
      'OverlapResolver',
      'DensityCostModel',
    ]);
  });

  it('restores into components with other class names but the same kind', () => {
    const snapshot = runOriginal(CONFIGURATIONS['flow routes']!, 50).sim.snapshot();
    class RenamedGuidance extends FlowRouteGuidance {}
    class RenamedForce extends PowerLawAvoidance {}
    class OtherForce extends PowerLawAvoidance {
      override readonly kind = 'other-force';
    }
    const restoreWith = (force: PowerLawAvoidance) =>
      restoreInFreshWorld(
        world => ({
          timestep: 1 / 20,
          guidance: new RenamedGuidance(world.pathfinder, 0),
          solver: new SocialForceSolver({ forces: [force, new Separation()] }),
        }),
        snapshot,
        false,
      );
    expect(restoreWith(new RenamedForce()).snapshot()).toEqual(snapshot);
    expect(() => restoreWith(new OtherForce())).toThrow(/configuration/);
  });

  it('compares components without a kind by their class name', () => {
    class CustomModifier {
      apply(): void {}
    }
    class OtherModifier {
      apply(): void {}
    }
    const withModifier = (modifier: CustomModifier) => () => ({ timestep: 1 / 20, preferredModifiers: [modifier] });
    const snapshot = runOriginal(withModifier(new CustomModifier()), 5).sim.snapshot();
    expect(restoreInFreshWorld(withModifier(new CustomModifier()), snapshot, false).tick).toBe(5);
    expect(() => restoreInFreshWorld(withModifier(new OtherModifier()), snapshot, false)).toThrow(/configuration/);
  });

  it('rejects other terrain', () => {
    const { sim } = runOriginal(CONFIGURATIONS['flow routes']!, TERRAIN_CHANGE_TICK + 10);
    expect(() => restoreInFreshWorld(CONFIGURATIONS['flow routes']!, sim.snapshot(), false)).toThrow(/terrain/);
    const congested = runOriginal(CONFIGURATIONS['flow routes with congestion']!, TERRAIN_CHANGE_TICK + 10).sim;
    expect(() =>
      restoreInFreshWorld(CONFIGURATIONS['flow routes with congestion']!, congested.snapshot(), false),
    ).toThrow(SnapshotError);
  });

  it('leaves the costs of the grid unchanged when a restore fails', () => {
    const optionsFor = CONFIGURATIONS['flow routes with congestion']!;
    const snapshot = runOriginal(optionsFor, TERRAIN_CHANGE_TICK + 10).sim.snapshot();
    const costsOf = (world: World) => world.grid.getSectors().map(sector => [...sector.getCostField().getCosts()]);
    const worldWithTerrain = (terrainChanged: boolean) => {
      const world = corridorWorld();
      if (terrainChanged) {
        world.grid.updateCosts(TERRAIN_CHANGE);
      }
      return world;
    };

    const restorable = worldWithTerrain(true);
    const baseCosts = costsOf(restorable);
    CrowdSimulation.restore(restorable.pathfinder, 0, optionsFor(restorable), snapshot);
    expect(costsOf(restorable)).not.toEqual(baseCosts);

    for (const [bytes, terrainChanged] of [
      [snapshot, false],
      [new Uint8Array([...snapshot, 0]), true],
    ] as const) {
      const world = worldWithTerrain(terrainChanged);
      const before = costsOf(world);
      expect(() => CrowdSimulation.restore(world.pathfinder, 0, optionsFor(world), bytes)).toThrow(SnapshotError);
      expect(costsOf(world)).toEqual(before);
    }
  });

  it('rejects broken snapshots', () => {
    const { sim } = runOriginal(CONFIGURATIONS['flow routes']!, 50);
    const snapshot = sim.snapshot();
    const restore = (bytes: Uint8Array) => restoreInFreshWorld(CONFIGURATIONS['flow routes']!, bytes, false);
    expect(() => restore(snapshot.slice(0, snapshot.length - 8))).toThrow(/truncated/);
    expect(() => restore(new Uint8Array([...snapshot, 0]))).toThrow(/trailing/);
    expect(() => restore(new Uint8Array(32))).toThrow(/not a crowd snapshot/);
    const otherFormat = snapshot.slice();
    new DataView(otherFormat.buffer).setFloat64(8, SNAPSHOT_FORMAT_VERSION + 1, true);
    expect(() => restore(otherFormat)).toThrow(/format/);
  });

  it('needs guidance and congestion that can save their state', () => {
    const world = corridorWorld();
    const guidance = {
      prepare: () => {},
      preferredVelocity: () => GuidanceStatus.OK,
      invalidate: () => {},
      release: () => {},
      dispose: () => {},
    };
    const sim = new CrowdSimulation(world.pathfinder, 0, { timestep: 1 / 20, guidance });
    expect(() => sim.snapshot()).toThrow(/guidance/);
    expect(() =>
      CrowdSimulation.restore(world.pathfinder, 0, { timestep: 1 / 20, guidance }, new Uint8Array()),
    ).toThrow(/guidance/);
    const congestion = {
      attach: () => {},
      observe: () => {},
      commit: () => ({ stale: new Set<number>(), unsafe: new Set<number>() }),
      field: undefined,
      dispose: () => {},
    };
    const congested = new CrowdSimulation(world.pathfinder, 0, { timestep: 1 / 20, congestion });
    expect(() => congested.snapshot()).toThrow(/congestion/);
    expect(() =>
      CrowdSimulation.restore(world.pathfinder, 0, { timestep: 1 / 20, congestion }, new Uint8Array()),
    ).toThrow(/congestion/);
  });

  it('writes strings, numbers and bytes that read back unchanged', () => {
    const writer = new SnapshotWriter();
    writer.string('größe €');
    writer.boolean(true);
    writer.boolean(false);
    writer.numbers(new Float64Array(400).fill(-0));
    writer.byteArray(new Uint8Array(5000).fill(7));
    const reader = new SnapshotReader(writer.finish());
    expect(reader.string()).toBe('größe €');
    expect(reader.boolean()).toBe(true);
    expect(reader.boolean()).toBe(false);
    expect(Object.is(reader.numbers()[399], -0)).toBe(true);
    expect(reader.byteArray()).toEqual(new Uint8Array(5000).fill(7));
    reader.assertEnd();
  });

  it('rejects an invalid length', () => {
    for (const length of [-1, 0.5, Number.NaN, Infinity]) {
      const writer = new SnapshotWriter();
      writer.number(length);
      const snapshot = writer.finish();
      expect(() => new SnapshotReader(snapshot).string()).toThrow(SnapshotError);
      expect(() => new SnapshotReader(snapshot).numbers()).toThrow(/invalid length/);
      expect(() => new SnapshotReader(snapshot).byteArray()).toThrow(/invalid length/);
    }
  });

  it('rejects flow routes and agents that do not fit the grid or each other', () => {
    const { pathfinder } = corridorWorld();
    const loadRoutes = (writeRest: (writer: SnapshotWriter) => void) => () => {
      const writer = new SnapshotWriter();
      for (const counter of [0, 0, 0, 0]) {
        writer.number(counter);
      }
      writer.numbers([]);
      writeRest(writer);
      new FlowRouteGuidance(pathfinder, 0).loadState(new SnapshotReader(writer.finish()));
    };
    expect(loadRoutes(writer => writer.numbers([99, 0]))).toThrow(/no sector 99/);
    expect(
      loadRoutes(writer => {
        writer.numbers([]);
        writer.numbers([]);
        writer.number(1);
        writer.number(8);
        writer.byteArray(new Uint8Array(63));
      }),
    ).toThrow(/flow field size/);

    const writer = new SnapshotWriter();
    for (const header of [2, 2, 0.4]) {
      writer.number(header);
    }
    writer.numbers([0]);
    expect(() => new AgentStore().loadState(new SnapshotReader(writer.finish()))).toThrow(/expected 2 agent values/);
  });
});
