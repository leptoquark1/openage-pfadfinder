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

export const CROWD_TIMESTEP = 1 / 60;
export const MAX_CROWD_STEPS = 3;

export type GuidanceMode = 'flow' | 'path';
export type SolverKind = 'socialForce' | 'orca';
export type TargetsKind = 'cellCenter' | 'slots';
export type ArrivalKind = 'hold' | 'stepAsideReturnHome';
export type SideSetting = 'right' | 'left' | 'off';
export type MathMode = 'native' | 'strict';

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

export interface CrowdSettings {
  readonly guidance: GuidanceMode;
  readonly solver: SolverKind;
  readonly targets: TargetsKind;
  readonly arrival: ArrivalKind;
  readonly sideRule: SideSetting;
  readonly congestion: boolean;
  readonly math: MathMode;
  readonly planningInterval: number;
  readonly options: CrowdOptionValues;
}

export type CrowdSettingsPatch = Partial<Omit<CrowdSettings, 'options'>> & {
  readonly options?: { readonly [G in OptionGroup]?: Partial<CrowdOptionValues[G]> };
};

interface ParameterBase<K extends string> {
  readonly key: K;
  readonly label: string;
  readonly description: string;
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
  description: string,
): NumberParameter<K> {
  return { kind: 'number', key, label, unit, min, max, step, description };
}

function toggle<K extends string>(key: K, label: string, description: string): ToggleParameter<K> {
  return { kind: 'toggle', key, label, description };
}

const BRAKING_DESCRIPTION = 'Agents brake linearly within this distance of the target. 0 keeps full speed.';
const RETRY_DESCRIPTION = 'Ticks until an unreachable goal is planned again (60 ticks = 1 s).';

export const CROWD_PARAMETERS: { readonly [G in OptionGroup]: ParameterGroup<G> } = {
  simulation: {
    title: 'Simulation',
    parameters: [
      number(
        'neighborRadius',
        'Neighbor radius',
        'cells',
        1,
        10,
        0.1,
        'Only agents within this distance enter avoidance. Larger values react earlier but cost more.',
      ),
      number(
        'maxNeighbors',
        'Max neighbors',
        '',
        1,
        32,
        1,
        'Neighbors per agent, nearest first. Caps the cost in dense crowds.',
      ),
      number(
        'arrivalRadius',
        'Arrival radius',
        'cells',
        0.05,
        1,
        0.01,
        'An agent arrives once its center is this close to its target.',
      ),
      number(
        'arrivalChainGap',
        'Arrival chain gap',
        'cells',
        0,
        1,
        0.01,
        'Agents also arrive this close to an agent resting at the same goal. 0 turns it off.',
      ),
      number(
        'stuckDistance',
        'Stuck distance',
        'cells',
        0,
        2,
        0.05,
        'Less progress than this within the stuck time marks the agent STUCK.',
      ),
      number('stuckTime', 'Stuck time', 's', 0.25, 10, 0.25, 'Time window of the stuck check.'),
    ],
  },
  overlap: {
    title: 'Overlap resolution',
    parameters: [
      number(
        'iterations',
        'Passes',
        '',
        0,
        10,
        1,
        'Correction passes per tick that push overlapping agents apart. 0 turns them off.',
      ),
      number('stiffness', 'Stiffness', '', 0.05, 1, 0.05, 'Share of an overlap removed per pass.'),
    ],
  },
  flowRoute: {
    title: 'Flow field',
    parameters: [
      number(
        'lookahead',
        'Route look-ahead',
        'cells',
        1,
        48,
        1,
        'Cells followed ahead along the route; agents aim at the furthest one in sight. 1 follows cell by cell.',
      ),
      number('slowRadius', 'Braking radius', 'cells', 0, 4, 0.1, BRAKING_DESCRIPTION),
      number(
        'maxPlansPerTick',
        'Plans per tick',
        '',
        1,
        32,
        1,
        'Route plans per tick. Spreads the cost of a mass order over several ticks.',
      ),
      number('retryInterval', 'Retry interval', 'ticks', 0, 200, 5, RETRY_DESCRIPTION),
      number(
        'routeTtl',
        'Route lifetime',
        'ticks',
        10,
        1000,
        10,
        'Ticks after which an unused route leaves the cache.',
      ),
    ],
  },
  path: {
    title: 'Single path',
    parameters: [
      number('replanInterval', 'Replan interval', 's', 0, 10, 0.1, 'Periodic replan of every path. 0 turns it off.'),
      number('slowRadius', 'Braking radius', 'cells', 0, 4, 0.1, BRAKING_DESCRIPTION),
      number(
        'waypointRadius',
        'Waypoint radius',
        'cells',
        0.05,
        1,
        0.05,
        'Distance at which a waypoint counts as reached.',
      ),
      number(
        'maxPlansPerTick',
        'Plans per tick',
        '',
        1,
        32,
        1,
        'Path plans per tick. Blocked lines replan outside this budget.',
      ),
      number('retryInterval', 'Retry interval', 'ticks', 0, 200, 5, RETRY_DESCRIPTION),
    ],
  },
  socialForce: {
    title: 'Social force',
    parameters: [
      number(
        'relaxationTime',
        'Relaxation time',
        's',
        0.05,
        1.5,
        0.01,
        'Time constant with which the velocity follows the preferred one. Short values react sharply.',
      ),
    ],
  },
  powerLaw: {
    title: 'Avoidance',
    parameters: [
      number(
        'strength',
        'Avoidance',
        '',
        0,
        5,
        0.1,
        'Strength k of the time-to-collision power law. Higher values steer away earlier.',
      ),
      number('horizon', 'Look-ahead', 's', 0.5, 6, 0.1, 'Collisions further away than this are ignored.'),
      number(
        'tau0',
        'Avoidance decay',
        's',
        0.1,
        6,
        0.1,
        'Exponential cutoff τ₀. Larger values weigh distant collisions more.',
      ),
      number(
        'tauMin',
        'Saturation below',
        's',
        0.05,
        1,
        0.05,
        'Below this time to collision, the force stops growing.',
      ),
      number('maxForce', 'Avoidance max force', '', 0, 40, 0.1, 'Cap of the summed avoidance force.'),
    ],
  },
  separation: {
    title: 'Separation',
    parameters: [
      number('range', 'Personal space', 'cells', 0.05, 1, 0.05, 'Gap between bodies below which separation pushes.'),
      number(
        'strength',
        'Separation strength',
        '',
        0,
        20,
        0.1,
        'Push at contact, fading linearly to 0 at the personal space.',
      ),
    ],
  },
  sideRule: {
    title: 'Side rule',
    parameters: [
      number(
        'strength',
        'Side strength',
        '',
        0,
        2,
        0.01,
        'Largest turn towards the kept side in counter-flow; 1 equals 45°.',
      ),
      number(
        'horizon',
        'Side look-ahead',
        's',
        0.1,
        6,
        0.05,
        'Counter-flow further than this from collision is ignored.',
      ),
      number('inflate', 'Side body scale', '×', 1, 3, 0.05, 'Bodies count this much wider for the collision test.'),
      number(
        'angle',
        'Counter-flow angle',
        '°',
        0,
        90,
        1,
        'A neighbor heading within this angle of the opposite direction counts as counter-flow.',
      ),
      number(
        'lateral',
        'Natural pass offset',
        '',
        0,
        2,
        0.05,
        'Neighbors offset further than this share of the combined radius pass without bias.',
      ),
      toggle('overtake', 'Overtake', 'Overtake slower agents ahead on the other side.'),
      number(
        'overtakeBelow',
        'Overtake below',
        '× speed',
        0,
        1,
        0.05,
        'Only agents slower than this share of the own speed are overtaken.',
      ),
    ],
  },
  orca: {
    title: 'ORCA',
    parameters: [
      number(
        'timeHorizon',
        'Time horizon',
        's',
        0.25,
        10,
        0.25,
        'Collisions with agents are avoided for this long. Larger values react earlier but leave fewer velocities.',
      ),
      number(
        'obstacleTimeHorizon',
        'Obstacle time horizon',
        's',
        0,
        2,
        0.05,
        'Collisions with walls are avoided for this long. 0 leaves walls to the wall collision.',
      ),
    ],
  },
  slots: {
    title: 'Slots',
    parameters: [
      number('spacing', 'Slot spacing', 'cells', 0.3, 3, 0.05, 'Distance between slots on the hexagonal lattice.'),
      number(
        'searchRadius',
        'Search radius',
        'cells',
        0,
        16,
        1,
        'Slots lie within this many flood fill steps of the goal cell.',
      ),
    ],
  },
  stepAside: {
    title: 'Step aside',
    parameters: [
      number(
        'sideStepSpeed',
        'Side step speed',
        '× speed',
        0.1,
        1,
        0.05,
        'Side step speed as a share of the top speed.',
      ),
      number('returnDelay', 'Return delay', 's', 0, 5, 0.1, 'Calm time before the agent returns home.'),
      number(
        'horizon',
        'Threat look-ahead',
        's',
        0.25,
        5,
        0.25,
        "Movers reaching the agent's spot within this time count as a threat.",
      ),
      number('inflate', 'Threat body scale', '×', 1, 3, 0.05, 'Bodies count this much wider for the threat test.'),
      number('lookRadius', 'Threat radius', 'cells', 0.5, 8, 0.25, 'Search radius for movers around the parked agent.'),
      number(
        'homeTolerance',
        'Home tolerance',
        'cells',
        0.02,
        1,
        0.01,
        'The agent rests again this close to its home.',
      ),
      number(
        'giveUpTime',
        'Give up after',
        's',
        0.5,
        20,
        0.5,
        'With its home occupied and no progress for this long, the agent settles.',
      ),
    ],
  },
  densityCost: {
    title: 'Congestion',
    parameters: [
      number('costPerDensity', 'Cost per density', '', 5, 120, 5, 'Surcharge per agent/cell above the free density.'),
      number('freeDensity', 'Free density', 'agents/cell', 0, 2, 0.05, 'Density that costs nothing extra.'),
      number('maxSurcharge', 'Max surcharge', '', 0, 254, 1, 'Upper limit of the surcharge.'),
      number(
        'smoothingTime',
        'Smoothing time',
        's',
        0,
        10,
        0.1,
        'Time constant of the density smoothing. 0 follows at once.',
      ),
      number(
        'riseThreshold',
        'Rise threshold',
        '',
        1,
        30,
        1,
        'A surcharge rises only once the target exceeds it by this much.',
      ),
      number(
        'fallThreshold',
        'Fall threshold',
        '',
        1,
        30,
        1,
        'A surcharge falls only once the target is this much below it.',
      ),
      number('maxStep', 'Max step', '', 1, 60, 1, 'Largest surcharge change per write.'),
      number('commitInterval', 'Commit interval', 's', 0.05, 5, 0.05, 'Interval of writes into the cost fields.'),
      number('dwellTime', 'Dwell time', 's', 0, 10, 0.1, 'Minimum time a sector keeps its costs after a write.'),
    ],
  },
};

export const PLANNING_INTERVAL_RANGE = { min: 50, max: 2000, step: 50 } as const;
export const PLANNING_INTERVAL_DESCRIPTION =
  'Minimum time between planning runs. Shorter values react faster but cost frame time.';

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
    orca: { ...LIBRARY_OPTIONS.orca, timeHorizon: 1 },
    slots: { spacing: 0.5, searchRadius: 6 },
    stepAside: { ...LIBRARY_OPTIONS.stepAside, horizon: 1, lookRadius: 4 },
  },
};

export const CROWD_PRESETS = {
  socialForce: SOCIAL_FORCE_STANDARD,
  calibrated: SOCIAL_FORCE_CALIBRATED,
  orca: ORCA_RTS,
} as const satisfies Record<string, CrowdSettings>;
export type CrowdPreset = keyof typeof CROWD_PRESETS;

export const DEFAULT_CROWD_SETTINGS: CrowdSettings = ORCA_RTS;

const STRATEGY_SELECTIONS = [
  'solver',
  'targets',
  'arrival',
  'sideRule',
] as const satisfies readonly (keyof CrowdSettings)[];

export function withCrowdPreset(settings: CrowdSettings, preset: CrowdPreset): CrowdSettings {
  const chosen = CROWD_PRESETS[preset];
  return {
    ...settings,
    ...Object.fromEntries(STRATEGY_SELECTIONS.map(key => [key, chosen[key]])),
    options: chosen.options,
  };
}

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

export function defaultCrowdPreset(settings: CrowdSettings): CrowdPreset {
  return settings.solver === 'orca' ? 'orca' : 'socialForce';
}

function sameValues(a: object, b: object): boolean {
  return Object.entries(a).every(([key, value]) => (b as Record<string, unknown>)[key] === value);
}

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

export interface ObstacleView {
  readonly x: number;
  readonly y: number;
  readonly half: number;
}

export class ObstacleRepulsion implements PreferredVelocityModifier {
  private readonly obstacles: () => readonly ObstacleView[];
  private readonly margin: number;
  private readonly strength: number;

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

function createGuidance(
  pathfinder: Pathfinder,
  gridId: number,
  settings: CrowdSettings,
): FlowRouteGuidance | PathGuidance {
  return settings.guidance === 'path'
    ? new PathGuidance(pathfinder, gridId, settings.options.path)
    : new FlowRouteGuidance(pathfinder, gridId, settings.options.flowRoute);
}

function createSolver(settings: CrowdSettings): {
  solver: SocialForceSolver | OrcaSolver;
  powerLaw: PowerLawAvoidance | null;
  separation: Separation | null;
} {
  if (settings.solver !== 'socialForce') {
    return { solver: new OrcaSolver(settings.options.orca), powerLaw: null, separation: null };
  }
  const powerLaw = new PowerLawAvoidance(settings.options.powerLaw);
  const separation = new Separation(settings.options.separation);
  return {
    solver: new SocialForceSolver({ ...settings.options.socialForce, forces: [powerLaw, separation] }),
    powerLaw,
    separation,
  };
}

function createSideRule(settings: CrowdSettings): SideRule | null {
  return settings.sideRule === 'off' ? null : new SideRule(sideRuleOptions(settings));
}

function createTargets(settings: CrowdSettings): TargetAssigner {
  return settings.targets === 'slots' ? new SlotTargets(settings.options.slots) : new CellCenterTargets();
}

function createArrival(settings: CrowdSettings): ArrivalBehavior {
  return settings.arrival === 'stepAsideReturnHome'
    ? new StepAsideReturnHome(settings.options.stepAside)
    : new HoldPosition();
}

function createCongestion(settings: CrowdSettings): DensityCostModel | null {
  return settings.congestion ? new DensityCostModel(settings.options.densityCost) : null;
}

export function createCrowd(
  pathfinder: Pathfinder,
  gridId: number,
  settings: CrowdSettings,
  obstacles: () => readonly ObstacleView[],
  snapshot?: Uint8Array,
): Crowd {
  const { options } = settings;
  const guidance = createGuidance(pathfinder, gridId, settings);
  const { solver, powerLaw, separation } = createSolver(settings);
  const sideRule = createSideRule(settings);
  const targets = createTargets(settings);
  const arrival = createArrival(settings);
  const overlap = new OverlapResolver(options.overlap);
  const congestion = createCongestion(settings);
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

export function needsNewCrowd(from: CrowdSettings, to: CrowdSettings): boolean {
  return (from.sideRule === 'off') !== (to.sideRule === 'off') || REBUILD_SELECTIONS.some(key => from[key] !== to[key]);
}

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
