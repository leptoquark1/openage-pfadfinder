import type { Pathfinder } from '@leptoquark1/openage-pfadfinder';
import {
  type CrowdContext,
  CrowdSimulation,
  DensityCostModel,
  FlowRouteGuidance,
  type NeighborList,
  PathGuidance,
  PowerLawAvoidance,
  type PreferredVelocityModifier,
  Separation,
  SideRule,
  type SideRuleOptions,
  type SteeringForce,
  type Vec2,
} from '@leptoquark1/openage-pfadfinder-crowd';

/** Fixed timestep of the crowd simulation; the world feeds it from the frame time. */
export const CROWD_TIMESTEP = 1 / 60;
/** Crowd steps per frame at most, so a slow frame does not snowball. */
export const MAX_CROWD_STEPS = 3;

/** Which side agents keep to in counter-flow; `off` turns the side rule off. */
export type SideSetting = 'right' | 'left' | 'off';
/** How agents are steered: along shared flow fields, or each along a path of its own. */
export type GuidanceMode = 'flow' | 'path';

/** How the crowd behaves, set in the crowd panel. */
export interface CrowdSettings {
  /** Side rule: dodge to this side in counter-flow, overtake on the other — lanes form. */
  readonly side: SideSetting;
  /** Shared flow fields (`FlowRouteGuidance`) or one path per agent (`PathGuidance`). */
  readonly guidance: GuidanceMode;
  /**
   * Flow field mode: cells followed ahead along the route, aiming at the
   * furthest one in straight sight; small values follow the flow's staircase
   * along the sector borders, large ones cut across it.
   */
  readonly routeLookahead: number;
  /** Strength k of the predictive avoidance (power law). */
  readonly avoidance: number;
  /** Look-ahead of the avoidance in seconds: collisions further away are ignored. */
  readonly lookahead: number;
  /** Personal space in cells: gap below which agents push each other away (separation). */
  readonly personalSpace: number;
  /** Milliseconds between planning ticks (grid sync, route planning); also the path replan interval. */
  readonly replanInterval: number;
  /** Density surcharge on the cost fields: crowds make cells more expensive. */
  readonly congestion: boolean;
  /** Surcharge per agent per cell above the free density. */
  readonly congestionCost: number;
  readonly avoidanceTau0: number;
  readonly avoidanceMaxForce: number;
  readonly separationStrength: number;
  readonly sideStrength: number;
  readonly sideHorizon: number;
  readonly sideInflate: number;
  readonly slowRadius: number;
  readonly neighborRadius: number;
  readonly maxNeighbors: number;
  readonly relaxationTime: number;
  readonly arrivalRadius: number;
  readonly arrivalChainGap: number;
}

export type CrowdTuning = Omit<CrowdSettings, 'side' | 'guidance' | 'replanInterval' | 'congestion' | 'congestionCost'>;

const STANDARD_TUNING: CrowdTuning = {
  routeLookahead: 24,
  avoidance: 1.5,
  lookahead: 3,
  personalSpace: 0.2,
  avoidanceTau0: 3,
  avoidanceMaxForce: 20,
  separationStrength: 8,
  sideStrength: 1,
  sideHorizon: 2,
  sideInflate: 1.5,
  slowRadius: 1.5,
  neighborRadius: 4,
  maxNeighbors: 10,
  relaxationTime: 0.5,
  arrivalRadius: 0.3125,
  arrivalChainGap: 0.2,
};

const CALIBRATED_TUNING: CrowdTuning = {
  routeLookahead: 24,
  avoidance: 1.025,
  lookahead: 3.081,
  personalSpace: 0.1,
  avoidanceTau0: 1.9,
  avoidanceMaxForce: 4.768,
  separationStrength: 3.024,
  sideStrength: 0.91,
  sideHorizon: 2.255,
  sideInflate: 1.353,
  slowRadius: 0,
  neighborRadius: 2.224,
  maxNeighbors: 13,
  relaxationTime: 0.1905,
  arrivalRadius: 0.4382,
  arrivalChainGap: 0.1263,
};

export const CROWD_PRESETS = { standard: STANDARD_TUNING, calibrated: CALIBRATED_TUNING } as const;
export type CrowdPreset = keyof typeof CROWD_PRESETS;

export function matchingCrowdPreset(settings: CrowdSettings): CrowdPreset | null {
  const presets = Object.keys(CROWD_PRESETS) as CrowdPreset[];
  return (
    presets.find(preset => {
      const tuning = CROWD_PRESETS[preset];
      return (Object.keys(tuning) as (keyof CrowdTuning)[]).every(key => tuning[key] === settings[key]);
    }) ?? null
  );
}

export const DEFAULT_CROWD_SETTINGS: CrowdSettings = {
  ...STANDARD_TUNING,
  side: 'right',
  guidance: 'flow',
  replanInterval: 100,
  congestion: false,
  congestionCost: 40,
};

/** Slider ranges of the numeric settings. */
export const CROWD_SETTING_RANGES = {
  routeLookahead: { min: 1, max: 48, step: 1 },
  avoidance: { min: 0, max: 5, step: 0.1 },
  lookahead: { min: 0.5, max: 6, step: 0.1 },
  personalSpace: { min: 0.05, max: 1, step: 0.05 },
  replanInterval: { min: 50, max: 2000, step: 50 },
  congestionCost: { min: 5, max: 120, step: 5 },
  avoidanceTau0: { min: 0.1, max: 6, step: 0.1 },
  avoidanceMaxForce: { min: 0, max: 40, step: 0.1 },
  separationStrength: { min: 0, max: 20, step: 0.1 },
  sideStrength: { min: 0, max: 2, step: 0.01 },
  sideHorizon: { min: 0.1, max: 6, step: 0.05 },
  sideInflate: { min: 1, max: 3, step: 0.05 },
  slowRadius: { min: 0, max: 4, step: 0.1 },
  neighborRadius: { min: 1, max: 8, step: 0.1 },
  maxNeighbors: { min: 1, max: 32, step: 1 },
  relaxationTime: { min: 0.05, max: 1.5, step: 0.01 },
  arrivalRadius: { min: 0.1, max: 1, step: 0.01 },
  arrivalChainGap: { min: 0, max: 1, step: 0.01 },
} as const satisfies Partial<Record<keyof CrowdSettings, { min: number; max: number; step: number }>>;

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
 * force pushes agents away from those whole cells, not just from the box:
 * an agent standing in a cell that is about to be stamped is pushed out
 * beforehand instead of being moved out of the new wall at once. It grows
 * from `margin` beyond the cells towards them and is strongest inside.
 * An example of a `SteeringForce` outside the plugin.
 */
export class ObstacleRepulsion implements SteeringForce {
  private readonly obstacles: () => readonly ObstacleView[];
  private readonly margin: number;
  private readonly strength: number;

  /**
   * @param obstacles read on every call, so the force always sees the current positions
   * @param margin distance (cells) beyond the covered cells at which the push starts
   * @param strength acceleration (cells/s²) right at the cells; twice that inside them
   */
  constructor(obstacles: () => readonly ObstacleView[], margin = 0.25, strength = 40) {
    this.obstacles = obstacles;
    this.margin = margin;
    this.strength = strength;
  }

  accumulate(ctx: CrowdContext, i: number, _neighbors: NeighborList, out: Vec2): void {
    const x = ctx.agents.x(i);
    const y = ctx.agents.y(i);
    const reach = ctx.agents.radius(i) + this.margin;
    for (const o of this.obstacles()) {
      // the cells the planning tick stamps: every cell the box touches
      const x0 = Math.floor(o.x - o.half);
      const x1 = Math.floor(o.x + o.half) + 1;
      const y0 = Math.floor(o.y - o.half);
      const y1 = Math.floor(o.y + o.half) + 1;
      const cx = Math.min(Math.max(x, x0), x1);
      const cy = Math.min(Math.max(y, y0), y1);
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > 1e-9) {
        if (dist < reach) {
          const push = ((reach - dist) / reach) * this.strength;
          out.x += (dx / dist) * push;
          out.y += (dy / dist) * push;
        }
        continue;
      }
      // inside the covered cells: out through the nearest side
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

/** A crowd simulation and the strategy instances behind it, so settings can change them live. */
export interface Crowd {
  readonly simulation: CrowdSimulation;
  readonly guidance: FlowRouteGuidance | PathGuidance;
  readonly sideRule: SideRule;
  readonly avoidance: PowerLawAvoidance;
  readonly separation: Separation;
  readonly congestion: DensityCostModel | null;
}

function flowOptions(settings: CrowdSettings) {
  return { lookahead: settings.routeLookahead, slowRadius: settings.slowRadius };
}

function pathOptions(settings: CrowdSettings) {
  return { replanInterval: settings.replanInterval / 1000, slowRadius: settings.slowRadius };
}

function sideOptions(settings: CrowdSettings): SideRuleOptions {
  return {
    side: settings.side === 'left' ? 'left' : 'right',
    strength: settings.sideStrength,
    horizon: settings.sideHorizon,
    inflate: settings.sideInflate,
  };
}

function avoidanceOptions(settings: CrowdSettings) {
  return {
    strength: settings.avoidance,
    horizon: settings.lookahead,
    tau0: settings.avoidanceTau0,
    maxForce: settings.avoidanceMaxForce,
  };
}

function separationOptions(settings: CrowdSettings) {
  return { range: settings.personalSpace, strength: settings.separationStrength };
}

const REBUILD_SWITCHES = ['guidance', 'congestion'] as const satisfies readonly (keyof CrowdSettings)[];

const REBUILD_SLIDERS = [
  'neighborRadius',
  'maxNeighbors',
  'relaxationTime',
  'arrivalRadius',
  'arrivalChainGap',
] as const satisfies readonly (keyof CrowdSettings)[];

/** A crowd simulation on the world's grid with the given settings. */
export function createCrowd(
  pathfinder: Pathfinder,
  gridId: number,
  settings: CrowdSettings,
  obstacles: () => readonly ObstacleView[],
): Crowd {
  const guidance =
    settings.guidance === 'path'
      ? new PathGuidance(pathfinder, gridId, pathOptions(settings))
      : new FlowRouteGuidance(pathfinder, gridId, flowOptions(settings));
  const sideRule = new SideRule(sideOptions(settings));
  const avoidance = new PowerLawAvoidance(avoidanceOptions(settings));
  const separation = new Separation(separationOptions(settings));
  const congestion = settings.congestion ? new DensityCostModel({ costPerDensity: settings.congestionCost }) : null;
  const modifiers: PreferredVelocityModifier[] = settings.side === 'off' ? [] : [sideRule];
  const simulation = new CrowdSimulation(pathfinder, gridId, {
    timestep: CROWD_TIMESTEP,
    guidance,
    preferredModifiers: modifiers,
    forces: [avoidance, separation, new ObstacleRepulsion(obstacles)],
    congestion,
    neighborRadius: settings.neighborRadius,
    maxNeighbors: settings.maxNeighbors,
    relaxationTime: settings.relaxationTime,
    arrivalRadius: settings.arrivalRadius,
    arrivalChainGap: settings.arrivalChainGap,
  });
  return { simulation, guidance, sideRule, avoidance, separation, congestion };
}

/**
 * True when going from one setting to the other needs a new crowd: the side
 * rule turned on or off, another guidance, congestion on or off, or another
 * value the simulation only takes at construction. Everything else is changed live by `applyCrowdSettings`.
 */
export function needsNewCrowd(from: CrowdSettings, to: CrowdSettings): boolean {
  return switchNeedsNewCrowd(from, to) || REBUILD_SLIDERS.some(key => from[key] !== to[key]);
}

/** True when a switch, not a slider, needs a new crowd: the side rule on or off, the guidance or congestion. */
export function switchNeedsNewCrowd(from: CrowdSettings, to: CrowdSettings): boolean {
  return (from.side === 'off') !== (to.side === 'off') || REBUILD_SWITCHES.some(key => from[key] !== to[key]);
}

/** Change the running strategies to the settings (those `needsNewCrowd` does not cover). */
export function applyCrowdSettings(crowd: Crowd, settings: CrowdSettings): void {
  if (settings.side !== 'off') {
    crowd.sideRule.configure(sideOptions(settings));
  }
  crowd.avoidance.configure(avoidanceOptions(settings));
  crowd.separation.configure(separationOptions(settings));
  crowd.congestion?.configure({ costPerDensity: settings.congestionCost });
  if (crowd.guidance instanceof PathGuidance) {
    crowd.guidance.configure(pathOptions(settings));
  } else {
    crowd.guidance.configure(flowOptions(settings));
  }
}

/** The settings with every numeric value clamped into its slider range. */
export function clampCrowdSettings(settings: CrowdSettings): CrowdSettings {
  const clamp = (key: keyof typeof CROWD_SETTING_RANGES, value: number) => {
    const { min, max } = CROWD_SETTING_RANGES[key];
    return Math.min(max, Math.max(min, value));
  };
  return {
    ...settings,
    routeLookahead: Math.round(clamp('routeLookahead', settings.routeLookahead)),
    avoidance: clamp('avoidance', settings.avoidance),
    lookahead: clamp('lookahead', settings.lookahead),
    personalSpace: clamp('personalSpace', settings.personalSpace),
    replanInterval: clamp('replanInterval', settings.replanInterval),
    congestionCost: clamp('congestionCost', settings.congestionCost),
    avoidanceTau0: clamp('avoidanceTau0', settings.avoidanceTau0),
    avoidanceMaxForce: clamp('avoidanceMaxForce', settings.avoidanceMaxForce),
    separationStrength: clamp('separationStrength', settings.separationStrength),
    sideStrength: clamp('sideStrength', settings.sideStrength),
    sideHorizon: clamp('sideHorizon', settings.sideHorizon),
    sideInflate: clamp('sideInflate', settings.sideInflate),
    slowRadius: clamp('slowRadius', settings.slowRadius),
    neighborRadius: clamp('neighborRadius', settings.neighborRadius),
    maxNeighbors: Math.round(clamp('maxNeighbors', settings.maxNeighbors)),
    relaxationTime: clamp('relaxationTime', settings.relaxationTime),
    arrivalRadius: clamp('arrivalRadius', settings.arrivalRadius),
    arrivalChainGap: clamp('arrivalChainGap', settings.arrivalChainGap),
  };
}
