import type { Pathfinder } from '@leptoquark1/openage-pfadfinder';
import {
  type ArrivalBehavior,
  CellCenterTargets,
  type CrowdContext,
  type CrowdOptions,
  CrowdSimulation,
  type CrowdTuning,
  DensityCostModel,
  type DensityCostOptions,
  FlowRouteGuidance,
  type FlowRouteGuidanceOptions,
  HoldPosition,
  type NeighborList,
  OrcaSolver,
  type OrcaSolverOptions,
  OverlapResolver,
  type OverlapResolverOptions,
  PathGuidance,
  type PathGuidanceOptions,
  PowerLawAvoidance,
  type PowerLawOptions,
  type PreferredVelocityModifier,
  Separation,
  type SeparationOptions,
  SideRule,
  type SideRuleOptions,
  SlotTargets,
  type SlotTargetsOptions,
  SocialForceSolver,
  type SocialForceSolverOptions,
  StepAsideReturnHome,
  type StepAsideReturnHomeOptions,
  type TargetAssigner,
  type Vec2,
} from '@leptoquark1/openage-pfadfinder-crowd';

/** Fixed timestep of the crowd simulation; the world feeds it from the frame time. */
export const CROWD_TIMESTEP = 1 / 60;
/** Crowd steps per frame at most, so a slow frame does not snowball. */
export const MAX_CROWD_STEPS = 3;

/** How agents are steered: along shared flow fields, or each along a path of its own. */
export type GuidanceMode = 'flow' | 'path';
/** How an agent picks its velocity: social forces or optimal reciprocal collision avoidance. */
export type SolverKind = 'socialForce' | 'orca';
/** Where within the goal an agent heads: the goal cell center or a slot of its own. */
export type TargetsKind = 'cellCenter' | 'slots';
/** What an agent at rest does: stand still, or step aside for movers and return home. */
export type ArrivalKind = 'hold' | 'stepAsideReturnHome';
/** Which side agents keep to in counter-flow; `off` turns the side rule off. */
export type SideSetting = 'right' | 'left' | 'off';
export type MathMode = 'native' | 'strict';

/** The options of every implementation, each kept while another one is active. */
export interface CrowdOptionValues {
  readonly simulation: Required<CrowdTuning>;
  readonly overlap: Required<OverlapResolverOptions>;
  readonly flowRoute: Required<FlowRouteGuidanceOptions>;
  readonly path: Required<PathGuidanceOptions>;
  readonly socialForce: Required<SocialForceSolverOptions>;
  readonly powerLaw: Required<PowerLawOptions>;
  readonly separation: Required<SeparationOptions>;
  readonly sideRule: Required<Omit<SideRuleOptions, 'side'>>;
  readonly orca: Required<OrcaSolverOptions>;
  readonly slots: Required<SlotTargetsOptions>;
  readonly stepAside: Required<StepAsideReturnHomeOptions>;
  readonly densityCost: Required<DensityCostOptions>;
}

export type OptionGroup = keyof CrowdOptionValues;

/** How the crowd behaves, set in the crowd panel: one selection per axis and the options of every implementation. */
export interface CrowdSettings {
  readonly guidance: GuidanceMode;
  readonly solver: SolverKind;
  readonly targets: TargetsKind;
  readonly arrival: ArrivalKind;
  readonly sideRule: SideSetting;
  readonly congestion: boolean;
  readonly math: MathMode;
  /** Milliseconds between planning ticks (grid sync, route planning). */
  readonly planningInterval: number;
  readonly options: CrowdOptionValues;
}

/** A change to the settings: any selection, and any options of any implementation. */
export type CrowdSettingsPatch = Partial<Omit<CrowdSettings, 'options'>> & {
  readonly options?: { readonly [G in OptionGroup]?: Partial<CrowdOptionValues[G]> };
};

interface ParameterBase<K extends string> {
  readonly key: K;
  readonly label: string;
}

export interface NumberParameter<K extends string = string> extends ParameterBase<K> {
  readonly kind: 'number';
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export interface ToggleParameter<K extends string = string> extends ParameterBase<K> {
  readonly kind: 'toggle';
}

export type Parameter<K extends string = string> = NumberParameter<K> | ToggleParameter<K>;

export interface ParameterGroup<G extends OptionGroup = OptionGroup> {
  readonly title: string;
  readonly parameters: readonly Parameter<Extract<keyof CrowdOptionValues[G], string>>[];
}

function number<K extends string>(
  key: K,
  label: string,
  unit: string,
  min: number,
  max: number,
  step: number,
): NumberParameter<K> {
  return { kind: 'number', key, label, unit, min, max, step };
}

function toggle<K extends string>(key: K, label: string): ToggleParameter<K> {
  return { kind: 'toggle', key, label };
}

/** Every option of every implementation: label, unit and range. The panel renders its controls from it. */
export const CROWD_PARAMETERS: { readonly [G in OptionGroup]: ParameterGroup<G> } = {
  simulation: {
    title: 'Simulation',
    parameters: [
      number('neighborRadius', 'Neighbor radius', 'cells', 1, 10, 0.1),
      number('maxNeighbors', 'Max neighbors', '', 1, 32, 1),
      number('arrivalRadius', 'Arrival radius', 'cells', 0.05, 1, 0.01),
      number('arrivalChainGap', 'Arrival chain gap', 'cells', 0, 1, 0.01),
      number('stuckDistance', 'Stuck distance', 'cells', 0, 2, 0.05),
      number('stuckTime', 'Stuck time', 's', 0.25, 10, 0.25),
    ],
  },
  overlap: {
    title: 'Overlap resolution',
    parameters: [number('iterations', 'Passes', '', 0, 10, 1), number('stiffness', 'Stiffness', '', 0.05, 1, 0.05)],
  },
  flowRoute: {
    title: 'Flow field',
    parameters: [
      number('lookahead', 'Route look-ahead', 'cells', 1, 48, 1),
      number('slowRadius', 'Braking radius', 'cells', 0, 4, 0.1),
      number('maxPlansPerTick', 'Plans per tick', '', 1, 32, 1),
      number('retryInterval', 'Retry interval', 'ticks', 0, 200, 5),
      number('routeTtl', 'Route lifetime', 'ticks', 10, 1000, 10),
    ],
  },
  path: {
    title: 'Single path',
    parameters: [
      number('replanInterval', 'Replan interval', 's', 0, 10, 0.1),
      number('slowRadius', 'Braking radius', 'cells', 0, 4, 0.1),
      number('waypointRadius', 'Waypoint radius', 'cells', 0.05, 1, 0.05),
      number('maxPlansPerTick', 'Plans per tick', '', 1, 32, 1),
      number('retryInterval', 'Retry interval', 'ticks', 0, 200, 5),
    ],
  },
  socialForce: {
    title: 'Social force',
    parameters: [number('relaxationTime', 'Relaxation time', 's', 0.05, 1.5, 0.01)],
  },
  powerLaw: {
    title: 'Avoidance',
    parameters: [
      number('strength', 'Avoidance', '', 0, 5, 0.1),
      number('horizon', 'Look-ahead', 's', 0.5, 6, 0.1),
      number('tau0', 'Avoidance decay', 's', 0.1, 6, 0.1),
      number('tauMin', 'Saturation below', 's', 0.05, 1, 0.05),
      number('maxForce', 'Avoidance max force', '', 0, 40, 0.1),
    ],
  },
  separation: {
    title: 'Separation',
    parameters: [
      number('range', 'Personal space', 'cells', 0.05, 1, 0.05),
      number('strength', 'Separation strength', '', 0, 20, 0.1),
    ],
  },
  sideRule: {
    title: 'Side rule',
    parameters: [
      number('strength', 'Side strength', '', 0, 2, 0.01),
      number('horizon', 'Side look-ahead', 's', 0.1, 6, 0.05),
      number('inflate', 'Side body scale', '×', 1, 3, 0.05),
      number('angle', 'Counter-flow angle', '°', 0, 90, 1),
      number('lateral', 'Natural pass offset', '', 0, 2, 0.05),
      toggle('overtake', 'Overtake'),
      number('overtakeBelow', 'Overtake below', '× speed', 0, 1, 0.05),
    ],
  },
  orca: {
    title: 'ORCA',
    parameters: [number('timeHorizon', 'Time horizon', 's', 0.25, 10, 0.25)],
  },
  slots: {
    title: 'Slots',
    parameters: [
      number('spacing', 'Slot spacing', 'cells', 0.3, 3, 0.05),
      number('searchRadius', 'Search radius', 'cells', 0, 16, 1),
    ],
  },
  stepAside: {
    title: 'Step aside',
    parameters: [
      number('sideStepSpeed', 'Side step speed', '× speed', 0.1, 1, 0.05),
      number('returnDelay', 'Return delay', 's', 0, 5, 0.1),
      number('horizon', 'Threat look-ahead', 's', 0.25, 5, 0.25),
      number('inflate', 'Threat body scale', '×', 1, 3, 0.05),
      number('lookRadius', 'Threat radius', 'cells', 0.5, 8, 0.25),
      number('homeTolerance', 'Home tolerance', 'cells', 0.02, 1, 0.01),
      number('giveUpTime', 'Give up after', 's', 0.5, 20, 0.5),
    ],
  },
  densityCost: {
    title: 'Congestion',
    parameters: [
      number('costPerDensity', 'Cost per density', '', 5, 120, 5),
      number('freeDensity', 'Free density', 'agents/cell', 0, 2, 0.05),
      number('maxSurcharge', 'Max surcharge', '', 0, 254, 1),
      number('smoothingTime', 'Smoothing time', 's', 0, 10, 0.1),
      number('riseThreshold', 'Rise threshold', '', 1, 30, 1),
      number('fallThreshold', 'Fall threshold', '', 1, 30, 1),
      number('maxStep', 'Max step', '', 1, 60, 1),
      number('commitInterval', 'Commit interval', 's', 0.05, 5, 0.05),
      number('dwellTime', 'Dwell time', 's', 0, 10, 0.1),
    ],
  },
};

/** Planning tick range of the panel, in milliseconds. */
export const PLANNING_INTERVAL_RANGE = { min: 50, max: 2000, step: 50 } as const;

/** The option groups whose implementation runs with these settings, in panel order. */
export function activeOptionGroups(settings: CrowdSettings): OptionGroup[] {
  return [
    settings.guidance === 'flow' ? 'flowRoute' : 'path',
    ...(settings.solver === 'socialForce' ? (['socialForce', 'powerLaw', 'separation'] as const) : (['orca'] as const)),
    ...(settings.sideRule === 'off' ? [] : (['sideRule'] as const)),
    ...(settings.targets === 'slots' ? (['slots'] as const) : []),
    ...(settings.arrival === 'stepAsideReturnHome' ? (['stepAside'] as const) : []),
    'simulation',
    'overlap',
    ...(settings.congestion ? (['densityCost'] as const) : []),
  ];
}

const LIBRARY_OPTIONS: CrowdOptionValues = {
  simulation: {
    neighborRadius: 4,
    maxNeighbors: 10,
    arrivalRadius: 0.3125,
    arrivalChainGap: 0.2,
    stuckDistance: 0.5,
    stuckTime: 2,
  },
  overlap: new OverlapResolver().options,
  flowRoute: { maxPlansPerTick: 8, lookahead: 24, slowRadius: 1.5, retryInterval: 20, routeTtl: 200 },
  path: { maxPlansPerTick: 8, replanInterval: 0.1, waypointRadius: 0.35, slowRadius: 1.5, retryInterval: 20 },
  socialForce: new SocialForceSolver().options,
  powerLaw: new PowerLawAvoidance().options,
  separation: new Separation().options,
  sideRule: withoutSide(new SideRule().options),
  orca: new OrcaSolver().options,
  slots: new SlotTargets().options,
  stepAside: new StepAsideReturnHome().options,
  densityCost: new DensityCostModel().options,
};

function withoutSide({ side: _side, ...options }: Required<SideRuleOptions>): Required<Omit<SideRuleOptions, 'side'>> {
  return options;
}

const SOCIAL_FORCE_STANDARD: CrowdSettings = {
  guidance: 'flow',
  solver: 'socialForce',
  targets: 'cellCenter',
  arrival: 'hold',
  sideRule: 'right',
  congestion: false,
  math: 'native',
  planningInterval: 100,
  options: LIBRARY_OPTIONS,
};

const SOCIAL_FORCE_CALIBRATED: CrowdSettings = {
  ...SOCIAL_FORCE_STANDARD,
  options: {
    ...LIBRARY_OPTIONS,
    simulation: {
      ...LIBRARY_OPTIONS.simulation,
      neighborRadius: 2.224,
      maxNeighbors: 13,
      arrivalRadius: 0.4382,
      arrivalChainGap: 0.1263,
    },
    flowRoute: { ...LIBRARY_OPTIONS.flowRoute, slowRadius: 0 },
    path: { ...LIBRARY_OPTIONS.path, slowRadius: 0 },
    socialForce: { relaxationTime: 0.1905 },
    powerLaw: { ...LIBRARY_OPTIONS.powerLaw, strength: 1.025, horizon: 3.081, tau0: 1.9, maxForce: 4.768 },
    separation: { range: 0.1, strength: 3.024 },
    sideRule: { ...LIBRARY_OPTIONS.sideRule, strength: 0.91, horizon: 2.255, inflate: 1.353 },
  },
};

const ORCA_RTS: CrowdSettings = {
  ...SOCIAL_FORCE_STANDARD,
  solver: 'orca',
  targets: 'slots',
  arrival: 'stepAsideReturnHome',
  sideRule: 'off',
  options: {
    ...LIBRARY_OPTIONS,
    simulation: { ...LIBRARY_OPTIONS.simulation, neighborRadius: 6, arrivalChainGap: 0 },
    orca: { timeHorizon: 1 },
    slots: { spacing: 0.5, searchRadius: 6 },
    stepAside: { ...LIBRARY_OPTIONS.stepAside, horizon: 1, lookRadius: 4 },
  },
};

/** Complete settings of the strategies the panel offers. */
export const CROWD_PRESETS = {
  socialForce: SOCIAL_FORCE_STANDARD,
  calibrated: SOCIAL_FORCE_CALIBRATED,
  orca: ORCA_RTS,
} as const satisfies Record<string, CrowdSettings>;
export type CrowdPreset = keyof typeof CROWD_PRESETS;

export const DEFAULT_CROWD_SETTINGS: CrowdSettings = ORCA_RTS;

/** The selections a preset sets; guidance, congestion, math and the planning interval stay as they are. */
const STRATEGY_SELECTIONS = [
  'solver',
  'targets',
  'arrival',
  'sideRule',
] as const satisfies readonly (keyof CrowdSettings)[];

/** The settings with a preset's strategy: its selections and all its options. */
export function withCrowdPreset(settings: CrowdSettings, preset: CrowdPreset): CrowdSettings {
  const chosen = CROWD_PRESETS[preset];
  return {
    ...settings,
    ...Object.fromEntries(STRATEGY_SELECTIONS.map(key => [key, chosen[key]])),
    options: chosen.options,
  };
}

/** The preset whose selections and active options equal the settings, null for custom settings. */
export function matchingCrowdPreset(settings: CrowdSettings): CrowdPreset | null {
  const groups = activeOptionGroups(settings);
  return (
    (Object.keys(CROWD_PRESETS) as CrowdPreset[]).find(preset => {
      const chosen = CROWD_PRESETS[preset];
      return (
        STRATEGY_SELECTIONS.every(key => chosen[key] === settings[key]) &&
        groups.every(group => sameValues(chosen.options[group], settings.options[group]))
      );
    }) ?? null
  );
}

/** The preset the defaults button resets to: the one matching the selected solver. */
export function defaultCrowdPreset(settings: CrowdSettings): CrowdPreset {
  return settings.solver === 'orca' ? 'orca' : 'socialForce';
}

function sameValues(a: object, b: object): boolean {
  return Object.entries(a).every(([key, value]) => (b as Record<string, unknown>)[key] === value);
}

/** The settings with a patch applied, every number clamped into its range and whole where its step is whole. */
export function patchCrowdSettings(settings: CrowdSettings, patch: CrowdSettingsPatch): CrowdSettings {
  const { options: optionsPatch, ...selections } = patch;
  const options = { ...settings.options } as Record<OptionGroup, Record<string, number | boolean>>;
  for (const group of Object.keys(optionsPatch ?? {}) as OptionGroup[]) {
    const values: Record<string, number | boolean> = { ...options[group], ...optionsPatch?.[group] };
    for (const parameter of CROWD_PARAMETERS[group].parameters) {
      const value = values[parameter.key];
      if (parameter.kind === 'number' && typeof value === 'number') {
        values[parameter.key] = clampToParameter(parameter, value);
      }
    }
    options[group] = values;
  }
  const planningInterval = Math.min(
    PLANNING_INTERVAL_RANGE.max,
    Math.max(PLANNING_INTERVAL_RANGE.min, selections.planningInterval ?? settings.planningInterval),
  );
  return { ...settings, ...selections, planningInterval, options: options as unknown as CrowdOptionValues };
}

function clampToParameter({ min, max, step }: NumberParameter, value: number): number {
  const clamped = Math.min(max, Math.max(min, value));
  return Number.isInteger(step) && Number.isInteger(min) ? Math.round(clamped) : clamped;
}

/** A moving obstacle as the crowd sees it: center and half its box, in cells. */
export interface ObstacleView {
  readonly x: number;
  readonly y: number;
  readonly half: number;
}

/**
 * Keeps agents off the demo's moving obstacles between planning ticks: the
 * obstacles are walls only once the next tick stamps them into the cost
 * layer, and the tick stamps every cell an obstacle's box touches. So the
 * modifier turns the preferred velocity away from those whole cells, not
 * just from the box: an agent standing in a cell that is about to be
 * stamped leaves it beforehand instead of being moved out of the new wall
 * at once. The push grows from `margin` beyond the cells towards them and
 * is strongest inside. A `PreferredVelocityModifier`, so it works with
 * every velocity solver; an example of a strategy outside the plugin.
 */
export class ObstacleRepulsion implements PreferredVelocityModifier {
  private readonly obstacles: () => readonly ObstacleView[];
  private readonly margin: number;
  private readonly strength: number;

  /**
   * @param obstacles read on every call, so the modifier always sees the current positions
   * @param margin distance (cells) beyond the covered cells at which the push starts
   * @param strength velocity (cells/s) added right at the cells; twice that inside them
   */
  constructor(obstacles: () => readonly ObstacleView[], margin = 0.25, strength = 6) {
    this.obstacles = obstacles;
    this.margin = margin;
    this.strength = strength;
  }

  apply(ctx: CrowdContext, i: number, _neighbors: NeighborList, out: Vec2): void {
    const x = ctx.agents.x(i);
    const y = ctx.agents.y(i);
    const reach = ctx.agents.radius(i) + this.margin;
    for (const o of this.obstacles()) {
      const x0 = Math.floor(o.x - o.half);
      const x1 = Math.floor(o.x + o.half) + 1;
      const y0 = Math.floor(o.y - o.half);
      const y1 = Math.floor(o.y + o.half) + 1;
      const cx = Math.min(Math.max(x, x0), x1);
      const cy = Math.min(Math.max(y, y0), y1);
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > 1e-9) {
        if (dist < reach) {
          const push = ((reach - dist) / reach) * this.strength;
          out.x += (dx / dist) * push;
          out.y += (dy / dist) * push;
        }
        continue;
      }
      const left = x - x0;
      const right = x1 - x;
      const top = y - y0;
      const bottom = y1 - y;
      const nearest = Math.min(left, right, top, bottom);
      const push = 2 * this.strength;
      if (nearest === left) {
        out.x -= push;
      } else if (nearest === right) {
        out.x += push;
      } else if (nearest === top) {
        out.y -= push;
      } else {
        out.y += push;
      }
    }
  }
}

/** A crowd simulation and the active instance of every axis, so settings can change them live. */
export interface Crowd {
  readonly simulation: CrowdSimulation;
  readonly guidance: FlowRouteGuidance | PathGuidance;
  readonly solver: SocialForceSolver | OrcaSolver;
  readonly powerLaw: PowerLawAvoidance | null;
  readonly separation: Separation | null;
  readonly sideRule: SideRule | null;
  readonly targets: TargetAssigner;
  readonly arrival: ArrivalBehavior;
  readonly overlap: OverlapResolver;
  readonly congestion: DensityCostModel | null;
}

function sideRuleOptions(settings: CrowdSettings): SideRuleOptions {
  return { ...settings.options.sideRule, side: settings.sideRule === 'left' ? 'left' : 'right' };
}

/** A crowd simulation on the world's grid with the given settings; restored from `snapshot` when given. */
export function createCrowd(
  pathfinder: Pathfinder,
  gridId: number,
  settings: CrowdSettings,
  obstacles: () => readonly ObstacleView[],
  snapshot?: Uint8Array,
): Crowd {
  const { options } = settings;
  const guidance =
    settings.guidance === 'path'
      ? new PathGuidance(pathfinder, gridId, options.path)
      : new FlowRouteGuidance(pathfinder, gridId, options.flowRoute);
  const powerLaw = settings.solver === 'socialForce' ? new PowerLawAvoidance(options.powerLaw) : null;
  const separation = settings.solver === 'socialForce' ? new Separation(options.separation) : null;
  const solver =
    powerLaw && separation
      ? new SocialForceSolver({ ...options.socialForce, forces: [powerLaw, separation] })
      : new OrcaSolver(options.orca);
  const sideRule = settings.sideRule === 'off' ? null : new SideRule(sideRuleOptions(settings));
  const targets = settings.targets === 'slots' ? new SlotTargets(options.slots) : new CellCenterTargets();
  const arrival =
    settings.arrival === 'stepAsideReturnHome' ? new StepAsideReturnHome(options.stepAside) : new HoldPosition();
  const overlap = new OverlapResolver(options.overlap);
  const congestion = settings.congestion ? new DensityCostModel(options.densityCost) : null;
  const modifiers: PreferredVelocityModifier[] = [...(sideRule ? [sideRule] : []), new ObstacleRepulsion(obstacles)];
  const crowdOptions: CrowdOptions = {
    timestep: CROWD_TIMESTEP,
    math: settings.math,
    guidance,
    preferredModifiers: modifiers,
    solver,
    targets,
    arrival,
    overlap,
    congestion,
    ...options.simulation,
  };
  const simulation = snapshot
    ? CrowdSimulation.restore(pathfinder, gridId, crowdOptions, snapshot)
    : new CrowdSimulation(pathfinder, gridId, crowdOptions);
  return { simulation, guidance, solver, powerLaw, separation, sideRule, targets, arrival, overlap, congestion };
}

const REBUILD_SELECTIONS = [
  'guidance',
  'solver',
  'targets',
  'arrival',
  'congestion',
  'math',
] as const satisfies readonly (keyof CrowdSettings)[];

/**
 * True when going from one setting to the other needs a new crowd: another
 * implementation on an axis, the side rule on or off, congestion on or off
 * or another math mode. Every option changes live through `applyCrowdSettings`.
 */
export function needsNewCrowd(from: CrowdSettings, to: CrowdSettings): boolean {
  return (from.sideRule === 'off') !== (to.sideRule === 'off') || REBUILD_SELECTIONS.some(key => from[key] !== to[key]);
}

/** Change the running instances to the settings' options. */
export function applyCrowdSettings(crowd: Crowd, settings: CrowdSettings): void {
  const { options } = settings;
  crowd.simulation.configure(options.simulation);
  crowd.overlap.configure(options.overlap);
  if (crowd.guidance instanceof PathGuidance) {
    crowd.guidance.configure(options.path);
  } else {
    crowd.guidance.configure(options.flowRoute);
  }
  if (crowd.solver instanceof SocialForceSolver) {
    crowd.solver.configure(options.socialForce);
  } else {
    crowd.solver.configure(options.orca);
  }
  crowd.powerLaw?.configure(options.powerLaw);
  crowd.separation?.configure(options.separation);
  crowd.sideRule?.configure(sideRuleOptions(settings));
  if (crowd.targets instanceof SlotTargets) {
    crowd.targets.configure(options.slots);
  }
  if (crowd.arrival instanceof StepAsideReturnHome) {
    crowd.arrival.configure(options.stepAside);
  }
  crowd.congestion?.configure(options.densityCost);
}
