export { crowdPresets } from './presets.js';
export type { CrowdOptions, CrowdTuning } from './simulation.js';
export { CrowdSimulation } from './simulation.js';
export type { AgentId, AgentParams } from './types.js';
export { AgentState } from './types.js';

export type {
  AgentView,
  CrowdContext,
  CrowdMath,
  DensityFieldView,
  NavigationView,
  NeighborList,
  NeighborQuery,
} from './context.js';
export type { GuidanceProvider } from './guidance/types.js';
export { GuidanceStatus, Invalidation } from './guidance/types.js';
export type { CrowdLifecycle } from './lifecycle.js';
export type { VelocitySolver } from './solvers/types.js';
export type { TargetAssigner, TargetRequest } from './targets/types.js';
export type { ArrivalAction, ArrivalBehavior } from './arrival/types.js';
export type { PreferredVelocityModifier, SteeringForce } from './steering/types.js';
export type { CongestionCommit, CongestionModel, CostChange } from './congestion/types.js';

export type { FlowRouteGuidanceOptions } from './guidance/flow-route.js';
export { FlowRouteGuidance } from './guidance/flow-route.js';
export type { PathGuidanceOptions } from './guidance/path.js';
export { PathGuidance } from './guidance/path.js';
export type { SocialForceSolverOptions, SocialForceSolverParts } from './solvers/social-force.js';
export { SocialForceSolver } from './solvers/social-force.js';
export type { OrcaSolverOptions } from './solvers/orca.js';
export { OrcaSolver } from './solvers/orca.js';
export { HoldPosition } from './arrival/hold-position.js';
export type { StepAsideReturnHomeOptions } from './arrival/step-aside.js';
export { StepAsideReturnHome } from './arrival/step-aside.js';
export { CellCenterTargets } from './targets/cell-center.js';
export type { SlotTargetsOptions } from './targets/slots.js';
export { SlotTargets } from './targets/slots.js';
export type { PowerLawOptions } from './steering/power-law.js';
export { PowerLawAvoidance } from './steering/power-law.js';
export type { SeparationOptions } from './steering/separation.js';
export { Separation } from './steering/separation.js';
export type { SideRuleOptions } from './steering/side-rule.js';
export { SideRule } from './steering/side-rule.js';
export type { OverlapResolverOptions } from './collision/overlap.js';
export { OverlapResolver } from './collision/overlap.js';
export type { DensityCostOptions } from './congestion/density-cost.js';
export { DensityCostModel } from './congestion/density-cost.js';
export { DensityField } from './congestion/density-field.js';

export { isSweepClear, moveWithWalls, pushOut, resolveWalls } from './collision/walls.js';
export { GridNavigation } from './navigation.js';
export { SNAPSHOT_FORMAT_VERSION, SnapshotError, SnapshotReader, SnapshotWriter } from './snapshot.js';
export { nativeMath, strictCos, strictExp, strictMath, strictSin } from './strict-math.js';
export { timeToCollision } from './steering/ttc.js';
export type { Vec2 } from './vec2.js';
export {
  add,
  addScaled,
  clampLength,
  copy,
  cross,
  distanceSq,
  dot,
  length,
  lengthSq,
  normalize,
  perpRight,
  scale,
  set,
  sub,
  VEC2_EPSILON_SQ,
  vec2,
} from './vec2.js';
