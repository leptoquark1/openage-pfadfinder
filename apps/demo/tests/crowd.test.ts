import { buildGrid, COST_MIN, Pathfinder } from '@leptoquark1/openage-pfadfinder';
import { describe, expect, it } from 'vitest';
import {
  CellCenterTargets,
  CrowdSimulation,
  DensityCostModel,
  FlowRouteGuidance,
  HoldPosition,
  OrcaSolver,
  OverlapResolver,
  PathGuidance,
  PowerLawAvoidance,
  Separation,
  SideRule,
  SlotTargets,
  SocialForceSolver,
  StepAsideReturnHome,
} from '@leptoquark1/openage-pfadfinder-crowd';
import {
  activeOptionGroups,
  createCrowd,
  CROWD_PARAMETERS,
  CROWD_PRESETS,
  type CrowdPreset,
  DEFAULT_CROWD_SETTINGS,
  defaultCrowdPreset,
  matchingCrowdPreset,
  type NumberParameter,
  ObstacleRepulsion,
  type OptionGroup,
  PLANNING_INTERVAL_RANGE,
  patchCrowdSettings,
  withCrowdPreset,
} from '../src/world/crowd.js';
import { CELL_SIZE, MOB_RADIUS, World } from '../src/world/world.js';

const px = (cell: number) => cell * CELL_SIZE + CELL_SIZE / 2;

function gridWorld() {
  const pathfinder = new Pathfinder();
  const grid = buildGrid(new Uint8Array(16 * 16).fill(COST_MIN), { width: 16, height: 16 }, 8);
  pathfinder.addGrid(grid);
  return { pathfinder, grid };
}

function run(world: World, frames: number, from = 0): void {
  for (let i = 0; i < frames; i++) {
    world.step(16, from + i * 16);
  }
}

function minGap(world: World): number {
  const mobs = world.getMobs().filter(m => m.x !== m.spawnX || m.y !== m.spawnY);
  let min = Infinity;
  for (let i = 0; i < mobs.length; i++) {
    for (let j = i + 1; j < mobs.length; j++) {
      min = Math.min(min, Math.hypot(mobs[i]!.x - mobs[j]!.x, mobs[i]!.y - mobs[j]!.y) - 2 * MOB_RADIUS);
    }
  }
  return min;
}

describe('mobs as a crowd', () => {
  it('lets a group of mobs walk to the target without running into each other', () => {
    const world = new World();
    world.resize(32, 16);
    world.setTargetAt(px(28), px(8));
    for (let k = 0; k < 12; k++) {
      world.addMob(px(2 + (k % 4)), px(6 + Math.floor(k / 4)));
    }
    let gap = Infinity;
    let arrived = 0;
    const mobs = world.getMobs();
    const spawned = new Set<number>();
    for (let i = 0; i < 1200; i++) {
      world.step(16, i * 16);
      if (i > 10) {
        gap = Math.min(gap, minGap(world));
      }
      mobs.forEach((mob, k) => {
        if (i > 30 && mob.x === mob.spawnX && mob.y === mob.spawnY && !spawned.has(k)) {
          spawned.add(k);
          arrived++;
        }
      });
    }
    expect(arrived).toBeGreaterThanOrEqual(10);
    expect(gap).toBeGreaterThan(-MOB_RADIUS / 2);
  });

  it('moves mobs along library routes without a crowd when crowd handling is off', () => {
    const world = new World();
    world.setCrowdHandling(false);
    world.resize(32, 16);
    world.setTargetAt(px(28), px(8));
    for (let k = 0; k < 4; k++) {
      world.addMob(px(2), px(6 + k));
    }
    const mobs = world.getMobs();
    const arrived = new Set<number>();
    for (let i = 0; i < 1200; i++) {
      world.step(16, i * 16);
      mobs.forEach((mob, k) => {
        if (i > 30 && mob.x === mob.spawnX && mob.y === mob.spawnY) {
          arrived.add(k);
        }
      });
    }
    expect(world.getCrowdParts()).toBeNull();
    expect(mobs.every(mob => mob.agent === -1 && !mob.blocked)).toBe(true);
    expect(arrived.size).toBe(4);
    world.setCrowdHandling(true);
    expect(world.hasCrowdHandling()).toBe(true);
    expect(world.getCrowdParts()).not.toBeNull();
    expect(mobs.every(mob => mob.agent >= 0)).toBe(true);
  });

  it('starts with the defaults and switches the side rule without losing the mobs', () => {
    const world = new World();
    world.resize(16, 16);
    expect(world.getCrowdSettings()).toEqual(DEFAULT_CROWD_SETTINGS);
    world.addMob(px(2), px(2));
    world.setTargetAt(px(12), px(12));
    world.step(0, 100);
    run(world, 20, 200);
    const mob = world.getMobs()[0]!;
    const agent = mob.agent;
    world.setCrowdSettings({ sideRule: 'left' });
    expect(mob.agent).toBe(agent);
    world.setCrowdSettings({ sideRule: 'off' });
    expect(world.getCrowdSettings().sideRule).toBe('off');
    const before = { x: mob.x, y: mob.y };
    run(world, 60, 600);
    expect(Math.hypot(mob.x - before.x, mob.y - before.y)).toBeGreaterThan(CELL_SIZE);
  });

  it('clamps options into their ranges and rounds whole ones', () => {
    const world = new World();
    world.resize(16, 16);
    world.setCrowdSettings({
      options: { powerLaw: { strength: 99 }, separation: { range: 0 }, flowRoute: { lookahead: 7.4 } },
    });
    world.setCrowdSettings({ planningInterval: 1 });
    const { options, planningInterval } = world.getCrowdSettings();
    expect(options.powerLaw.strength).toBe(5);
    expect(options.powerLaw.horizon).toBe(DEFAULT_CROWD_SETTINGS.options.powerLaw.horizon);
    expect(options.separation.range).toBe(0.05);
    expect(options.flowRoute.lookahead).toBe(7);
    expect(planningInterval).toBe(PLANNING_INTERVAL_RANGE.min);
  });

  it('recognizes every preset and shows custom after any change of an active option', () => {
    const world = new World();
    world.resize(16, 16);
    world.setCrowdSettings({ guidance: 'path', congestion: true, planningInterval: 500 });
    for (const preset of Object.keys(CROWD_PRESETS) as CrowdPreset[]) {
      world.setCrowdSettings(withCrowdPreset(world.getCrowdSettings(), preset));
      expect(world.getCrowdSettings()).toMatchObject({ guidance: 'path', congestion: true, planningInterval: 500 });
      expect(matchingCrowdPreset(world.getCrowdSettings())).toBe(preset);
      for (const group of activeOptionGroups(world.getCrowdSettings())) {
        const parameter = CROWD_PARAMETERS[group].parameters[0]!;
        const value = (world.getCrowdSettings().options[group] as unknown as Record<string, number | boolean>)[
          parameter.key
        ];
        const changed = parameter.kind === 'toggle' ? !value : value === parameter.min ? parameter.max : parameter.min;
        const custom = patchCrowdSettings(world.getCrowdSettings(), {
          options: { [group]: { [parameter.key]: changed } },
        });
        expect(matchingCrowdPreset(custom), `${preset}: ${group}.${parameter.key}`).toBeNull();
      }
    }
    expect(defaultCrowdPreset(world.getCrowdSettings())).toBe('orca');
  });

  it('has a control for every option of every implementation', () => {
    const { pathfinder, grid } = gridWorld();
    const instances: { readonly [G in OptionGroup]: { readonly options: object } } = {
      simulation: new CrowdSimulation(pathfinder, grid.getId(), { timestep: 1 / 60 }),
      overlap: new OverlapResolver(),
      flowRoute: new FlowRouteGuidance(pathfinder, grid.getId()),
      path: new PathGuidance(pathfinder, grid.getId()),
      socialForce: new SocialForceSolver(),
      powerLaw: new PowerLawAvoidance(),
      separation: new Separation(),
      sideRule: new SideRule(),
      orca: new OrcaSolver(),
      slots: new SlotTargets(),
      stepAside: new StepAsideReturnHome(),
      densityCost: new DensityCostModel(),
    };
    for (const group of Object.keys(CROWD_PARAMETERS) as OptionGroup[]) {
      const covered = CROWD_PARAMETERS[group].parameters.map(p => p.key as string);
      const bySelection = group === 'sideRule' ? ['side'] : [];
      expect([...covered, ...bySelection].sort(), group).toEqual(Object.keys(instances[group].options).sort());
      expect(Object.keys(DEFAULT_CROWD_SETTINGS.options[group]).sort(), group).toEqual(covered.sort());
    }
  });

  it.each([
    ['guidance', 'path'],
    ['solver', 'socialForce'],
    ['targets', 'cellCenter'],
    ['arrival', 'hold'],
    ['sideRule', 'right'],
    ['math', 'strict'],
    ['congestion', true],
  ] as const)('keeps the mobs, their positions and velocities when %s switches', (key, value) => {
    const world = new World();
    world.resize(16, 16);
    world.setTargetAt(px(12), px(12));
    for (let k = 0; k < 6; k++) {
      world.addMob(px(2 + k), px(2));
    }
    run(world, 40);
    const simulation = () => world.getCrowdParts()!.simulation;
    const states = () =>
      world.getMobs().map(mob => ({ p: simulation().getPosition(mob.agent), v: simulation().getVelocity(mob.agent) }));
    const before = states();
    const old = simulation();
    world.setCrowdSettings({ [key]: value });
    expect(simulation()).not.toBe(old);
    expect(world.getMobs()).toHaveLength(6);
    expect(states()).toEqual(before);
  });

  it('restores the options of an implementation when switching back to it', () => {
    const world = new World();
    world.resize(16, 16);
    world.step(0, 100);
    world.setCrowdSettings({ options: { powerLaw: { strength: 3.3 }, orca: { timeHorizon: 4 } } });
    world.setCrowdSettings({ solver: 'orca' });
    expect(world.getCrowdParts()!.solver.options).toEqual({ timeHorizon: 4, obstacleTimeHorizon: 0 });
    world.setCrowdSettings({ solver: 'socialForce' });
    expect(world.getCrowdParts()!.powerLaw!.options.strength).toBe(3.3);
  });

  it('applies options to the running instances without a new crowd', () => {
    const world = new World();
    world.resize(16, 16);
    world.step(0, 100);
    world.setCrowdSettings(withCrowdPreset(world.getCrowdSettings(), 'orca'));
    const parts = world.getCrowdParts()!;
    world.setCrowdSettings({
      options: {
        simulation: { neighborRadius: 7 },
        orca: { timeHorizon: 3 },
        slots: { spacing: 1 },
        stepAside: { returnDelay: 2 },
        overlap: { iterations: 2 },
      },
    });
    expect(world.getCrowdParts()).toBe(parts);
    expect(parts.simulation.options.neighborRadius).toBe(7);
    expect(parts.solver.options).toEqual({ timeHorizon: 3, obstacleTimeHorizon: 0 });
    expect((parts.targets as SlotTargets).options.spacing).toBe(1);
    expect((parts.arrival as StepAsideReturnHome).options.returnDelay).toBe(2);
    expect(parts.overlap.options.iterations).toBe(2);
  });

  it.each([
    'neighborRadius',
    'maxNeighbors',
    'arrivalRadius',
    'arrivalChainGap',
    'stuckDistance',
    'stuckTime',
  ] as const)('accepts both ends of the %s range while the mobs walk', key => {
    for (const guidance of ['flow', 'path'] as const) {
      for (const end of ['min', 'max'] as const) {
        const world = new World();
        world.resize(16, 16);
        world.setCrowdSettings({ guidance });
        world.addMob(px(2), px(2));
        world.setTargetAt(px(12), px(12));
        world.step(0, 100);
        const parameter = CROWD_PARAMETERS.simulation.parameters.find(p => p.key === key) as NumberParameter;
        world.setCrowdSettings({ options: { simulation: { [key]: parameter[end] } } });
        expect(world.getCrowdSettings().options.simulation[key]).toBe(parameter[end]);
        run(world, 60, 200);
        const mob = world.getMobs()[0]!;
        expect(Math.hypot(mob.x - px(2), mob.y - px(2))).toBeGreaterThan(CELL_SIZE / 2);
      }
    }
  });

  it('runs the planning tick at the planning interval', () => {
    const plansIn = (interval: number) => {
      const world = new World();
      world.resize(16, 16);
      world.setCrowdSettings({ planningInterval: interval });
      world.addMob(px(2), px(2));
      world.setTargetAt(px(12), px(12));
      for (let i = 0; i < 120; i++) {
        world.step(16, i * 16.7);
      }
      return (
        world
          .getPerf()
          .snapshot()
          .phases.find(([name]) => name === 'Traces')?.[1].callsPerSecond ?? 0
      );
    };
    expect(plansIn(100)).toBeGreaterThan(plansIn(1000));
  });

  it('steers every mob along a path of its own in single path mode', () => {
    const world = new World();
    world.resize(32, 16);
    world.setCrowdSettings({ guidance: 'path' });
    for (let se = 0; se < 12; se++) {
      world.paintWall(px(10), px(se));
    }
    world.setTargetAt(px(20), px(4));
    world.addMob(px(2), px(4));
    world.addMob(px(3), px(5));
    run(world, 20);
    for (let i = 0; i < 4; i++) {
      world.step(0, 1000 + i * 200);
    }
    const [a, b] = world.getMobs();
    expect(a!.route).toBeNull();
    expect(world.getActiveRoutes()).toHaveLength(0);
    expect(world.getFlowOverlay().size).toBe(0);
    expect(a!.trace.at(-1)).toEqual({ ne: 20, se: 4 });
    expect(b!.trace.at(-1)).toEqual({ ne: 20, se: 4 });
    expect(a!.trace.some(c => c.se >= 12)).toBe(true);
    expect(a!.blocked).toBe(false);
    let arrived = false;
    for (let i = 0; i < 2000 && !arrived; i++) {
      world.step(16, 2000 + i * 16);
      arrived = a!.x === a!.spawnX && a!.y === a!.spawnY;
    }
    expect(arrived).toBe(true);
    world.setCrowdSettings({ guidance: 'flow' });
    for (let i = 0; i < 3; i++) {
      world.step(16, 40_000 + i * 200);
    }
    expect(world.getActiveRoutes().length).toBeGreaterThan(0);
  });

  it('reports a mob without a path as blocked in single path mode', () => {
    const world = new World();
    world.resize(16, 16);
    world.setCrowdSettings({ guidance: 'path' });
    for (let se = 0; se < 16; se++) {
      world.paintWall(px(8), px(se));
    }
    world.setTargetAt(px(12), px(4));
    world.addMob(px(2), px(4));
    for (let i = 0; i < 4; i++) {
      world.step(16, 100 + i * 200);
    }
    expect(world.getMobs()[0]!.blocked).toBe(true);
  });

  it('raises the costs under a jam with congestion on, and restores them when switched off', () => {
    const world = new World();
    world.resize(16, 16);
    world.setCrowdSettings({ congestion: true, options: { densityCost: { costPerDensity: 80 } } });
    world.setTargetAt(px(8), px(8));
    for (let k = 0; k < 30; k++) {
      world.addMob(px(6) + (k % 6) * 8, px(6) + Math.floor(k / 6) * 8);
    }
    run(world, 240);
    const grid = world.getGrid()!;
    const costOf = (ne: number, se: number) => {
      const sector = grid.getSectorAt(ne, se)!;
      const { localNe, localSe } = grid.globalToLocal(ne, se);
      return sector.getCostField().getCost(localNe, localSe);
    };
    let raised = 0;
    for (let se = 4; se < 12; se++) {
      for (let ne = 4; ne < 12; ne++) {
        if (costOf(ne, se) > COST_MIN) {
          raised++;
        }
      }
    }
    expect(raised).toBeGreaterThan(0);
    world.setCrowdSettings({ congestion: false });
    for (let se = 0; se < 16; se++) {
      for (let ne = 0; ne < 16; ne++) {
        expect(costOf(ne, se)).toBe(COST_MIN);
      }
    }
  });

  it('keeps terrain painted under a jam when congestion is switched off', () => {
    const world = new World();
    world.resize(16, 16);
    world.setCrowdSettings({ congestion: true });
    world.setTargetAt(px(8), px(8));
    for (let k = 0; k < 30; k++) {
      world.addMob(px(6) + (k % 6) * 8, px(6) + Math.floor(k / 6) * 8);
    }
    run(world, 120);
    world.paintTerrain(px(7), px(7), 'mud');
    run(world, 120, 2000);
    world.setCrowdSettings({ congestion: false });
    const grid = world.getGrid()!;
    const { localNe, localSe } = grid.globalToLocal(7, 7);
    expect(grid.getSectorAt(7, 7)!.getCostField().getCost(localNe, localSe)).toBe(7);
  });

  it('drops the crowd on reset and builds a new one with the next grid', () => {
    const world = new World();
    world.resize(16, 16);
    world.addMob(px(2), px(2));
    world.setTargetAt(px(12), px(12));
    world.step(0, 100);
    world.reset();
    world.addMob(px(3), px(3));
    world.setTargetAt(px(10), px(3));
    world.step(0, 300);
    const mob = world.getMobs()[0]!;
    run(world, 30, 400);
    expect(mob.x).toBeGreaterThan(px(3));
  });
});

describe('createCrowd', () => {
  it('builds the parts selected by each axis of the settings', () => {
    const { pathfinder, grid } = gridWorld();
    const orca = createCrowd(pathfinder, grid.getId(), DEFAULT_CROWD_SETTINGS, () => []);
    expect(orca.guidance).toBeInstanceOf(FlowRouteGuidance);
    expect(orca.solver).toBeInstanceOf(OrcaSolver);
    expect(orca.powerLaw).toBeNull();
    expect(orca.separation).toBeNull();
    expect(orca.sideRule).toBeNull();
    expect(orca.targets).toBeInstanceOf(SlotTargets);
    expect(orca.arrival).toBeInstanceOf(StepAsideReturnHome);
    expect(orca.congestion).toBeNull();

    const social = createCrowd(
      pathfinder,
      grid.getId(),
      patchCrowdSettings(withCrowdPreset(DEFAULT_CROWD_SETTINGS, 'socialForce'), {
        guidance: 'path',
        targets: 'cellCenter',
        arrival: 'hold',
        sideRule: 'right',
        congestion: true,
      }),
      () => [],
    );
    expect(social.guidance).toBeInstanceOf(PathGuidance);
    expect(social.solver).toBeInstanceOf(SocialForceSolver);
    expect(social.powerLaw).toBeInstanceOf(PowerLawAvoidance);
    expect(social.separation).toBeInstanceOf(Separation);
    expect(social.sideRule).toBeInstanceOf(SideRule);
    expect(social.targets).toBeInstanceOf(CellCenterTargets);
    expect(social.arrival).toBeInstanceOf(HoldPosition);
    expect(social.congestion).toBeInstanceOf(DensityCostModel);
  });
});

describe('ObstacleRepulsion', () => {
  it('pushes an agent away from a nearby obstacle box and ignores far ones', () => {
    const obstacles = [{ x: 5, y: 5, half: 0.4 }];
    const force = new ObstacleRepulsion(() => obstacles);
    const agents = {
      x: () => 5.7,
      y: () => 5,
      radius: () => 0.2,
    };
    const ctx = { agents } as unknown as Parameters<ObstacleRepulsion['apply']>[0];
    const neighbors = { count: 0, index: new Int32Array(0), distSq: new Float64Array(0) };
    const out = { x: 0, y: 0 };
    force.apply(ctx, 0, neighbors, out);
    expect(out.x).toBeGreaterThan(0);
    expect(out.y).toBeCloseTo(0);
    obstacles[0] = { x: 20, y: 20, half: 0.4 };
    const none = { x: 0, y: 0 };
    force.apply(ctx, 0, neighbors, none);
    expect(none).toEqual({ x: 0, y: 0 });
  });

  it('pushes an agent out of every cell the obstacle box touches, not just off the box', () => {
    const obstacles = [{ x: 5.1, y: 5.1, half: 0.4 }];
    const force = new ObstacleRepulsion(() => obstacles);
    const agents = { x: () => 4.2, y: () => 4.3, radius: () => 0.2 };
    const ctx = { agents } as unknown as Parameters<ObstacleRepulsion['apply']>[0];
    const neighbors = { count: 0, index: new Int32Array(0), distSq: new Float64Array(0) };
    const out = { x: 0, y: 0 };
    force.apply(ctx, 0, neighbors, out);
    expect(out.x).toBeLessThan(0);
    expect(out.y).toBe(0);
  });
});
