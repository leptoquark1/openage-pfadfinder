import type { OptionGroup } from '../../world/crowd.js';
import { SLOT_ILLUSTRATIONS, STEP_ASIDE_ILLUSTRATIONS } from './arrival.js';
import { DENSITY_COST_ILLUSTRATIONS } from './congestion.js';
import { FLOW_ROUTE_ILLUSTRATIONS, PATH_ILLUSTRATIONS } from './guidance.js';
import type { Illustrate } from './primitives.js';
import { OVERLAP_ILLUSTRATIONS, SIMULATION_ILLUSTRATIONS } from './simulation.js';
import {
  ORCA_ILLUSTRATIONS,
  POWER_LAW_ILLUSTRATIONS,
  SEPARATION_ILLUSTRATIONS,
  SIDE_RULE_ILLUSTRATIONS,
  SOCIAL_FORCE_ILLUSTRATIONS,
} from './solvers.js';

export const PARAMETER_ILLUSTRATIONS: { readonly [G in OptionGroup]: Readonly<Record<string, Illustrate>> } = {
  simulation: SIMULATION_ILLUSTRATIONS,
  overlap: OVERLAP_ILLUSTRATIONS,
  flowRoute: FLOW_ROUTE_ILLUSTRATIONS,
  path: PATH_ILLUSTRATIONS,
  socialForce: SOCIAL_FORCE_ILLUSTRATIONS,
  powerLaw: POWER_LAW_ILLUSTRATIONS,
  separation: SEPARATION_ILLUSTRATIONS,
  sideRule: SIDE_RULE_ILLUSTRATIONS,
  orca: ORCA_ILLUSTRATIONS,
  slots: SLOT_ILLUSTRATIONS,
  stepAside: STEP_ASIDE_ILLUSTRATIONS,
  densityCost: DENSITY_COST_ILLUSTRATIONS,
};
