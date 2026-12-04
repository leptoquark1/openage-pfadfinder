import { HoldPosition } from './arrival/hold-position.js';
import { StepAsideReturnHome } from './arrival/step-aside.js';
import type { CrowdOptions } from './simulation.js';
import { OrcaSolver } from './solvers/orca.js';
import { SocialForceSolver } from './solvers/social-force.js';
import { SideRule } from './steering/side-rule.js';
import { CellCenterTargets } from './targets/cell-center.js';
import { SlotTargets } from './targets/slots.js';

/**
 * Complete strategies, one implementation per axis, with fresh instances
 * on every call. Spread them into the options and override what differs:
 * `{ timestep, ...crowdPresets.orca(), neighborRadius: 7 }`.
 */
export const crowdPresets = {
  /** Social forces, side rule, everyone to the goal cell center, holding position on arrival: the defaults. */
  socialForce(): Partial<CrowdOptions> {
    return {
      solver: new SocialForceSolver(),
      targets: new CellCenterTargets(),
      arrival: new HoldPosition(),
      preferredModifiers: [new SideRule()],
    };
  },
  /** ORCA, a slot per agent, stepping aside for movers and returning home: units of an RTS game. */
  orca(): Partial<CrowdOptions> {
    return {
      solver: new OrcaSolver(),
      targets: new SlotTargets(),
      arrival: new StepAsideReturnHome(),
      preferredModifiers: [],
      arrivalChainGap: 0,
    };
  },
} as const;
