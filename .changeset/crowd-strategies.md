---
'@leptoquark1/openage-pfadfinder-crowd': minor
---

Velocity choice becomes an exchangeable `VelocitySolver`. `SocialForceSolver` holds the goal force, the steering forces and the acceleration clamp, so `forces` and `relaxationTime` move from `CrowdOptions` into it (`solver: new SocialForceSolver({ relaxationTime, forces })`). Every extension point may implement the optional `CrowdLifecycle` hooks (`prepare`, `release`, `dispose`, `saveState`, `loadState`), and `AgentView` gains `maxAccel(i)`. Snapshots compare every component by class and options (format version 2).
