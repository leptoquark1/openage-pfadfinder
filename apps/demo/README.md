# Demo

Interactive playground and guide for `@leptoquark1/openage-pfadfinder` and its crowd plugin (React + Vite). Section 10 of
the [architecture document](../../docs/ARCHITECTURE.md#10-the-demo-as-a-reference-consumer) describes how the demo uses
the packages.

```bash
pnpm dev        # development server on the package sources
pnpm test       # tests
pnpm test:perf  # timing-sensitive tests
```

## Scenes

The scene switch top left toggles between the two scenes.

**Sandbox.** The user places one target and single mobs. A mob returns to its spawn point after reaching the target. The
pathfinding switch moves the mobs one by one along their routes (Default) or as a crowd (Crowd).

**Crowds.** Groups of mobs with a start, a goal, a size, a speed (with spread) and a start delay walk to their goals and
come to rest there. A run is started, paused and restarted from its panel, at 0.25× to 4× speed. It ends once every group
arrived or every mob that has not arrived has been stuck for 2 s.

| Template | Setup |
| -------- | ----- |
| Crossing (default) | Four groups of 30 ± 20 % mobs, each from a corner to the opposite one |
| Parking | One group parks around the center; a second group sets off 8 s later and crosses it, which shows stepping aside and returning home with the ORCA preset |

Walls, terrain and moving obstacles are edited as in the Sandbox; mobs come from the groups only. The Start and Goal tools
move the selected group's start and goal. A change to a group's size, start, speed or delay (or a new group) takes effect
at once: in the setup the mobs are placed again, otherwise the scene restarts with them once the changes have paused for
300 ms (a dragged slider restarts once). Names and goals change without a restart.

## Around the crowd

- A `PreferredVelocityModifier` of the demo keeps mobs off moving obstacles between planning ticks with every velocity
  solver, and the planning tick stamps the obstacles into the cost layer.
- Terrain slows mobs down: `setMaxSpeed()` follows the cost of the mob's cell.
- A mob counts as blocked when the library has no route for it.

## Panels

Every control is an element on the canvas, there is no toolbar.

| Panel | Position | Content |
| ----- | -------- | ------- |
| Paint | Bottom center | Target and mobs (Crowds: goal and start), walls, moving and patrol obstacles, terrain, reset |
| View | Top right | Flow, traces and targets overlays, hints of the Sandbox (no target, mobs without a path) |
| Crowd simulation | Crowds only, draggable | Run control, speed, templates, groups |
| Crowd | Crowds only, draggable | Strategy and its options |
| Performance | Bottom right | Timings and determinism check, collapsed to a gauge icon until opened |
| Footer | Bottom left | Credits, share button, link to the guide |

**Paint panel.** A second click on the active tool or Escape deselects it and leaves the plain crosshair. A popover on the
wall button holds the maze and the scattered walls. Scatter rewrites the cells around the target, so it is disabled
without one and in the Crowds scene.

**View panel.** The traces and the flow overlay show the routes the mobs follow, so sectors no mob's route passes through
show no arrows. The Targets overlay draws every mob's target point and home, with a line from a yielding mob to its home.
Mobs that step aside get their own color.

**Crowd panel.** It offers a strategy dropdown (social force standard or calibrated, ORCA for RTS units, the default), one
implementation per axis (guidance, velocity solver, target model, behavior after arrival, side rule), the math mode
(native or strict lockstep), the planning interval and congestion. Its controls come from a declarative parameter schema
(`CROWD_PARAMETERS`) that lists every option of every implementation. The panel shows the options of the active
implementations in sections that start collapsed, except the simulation section. Options change the running instances
through `configure()`. Another implementation on an axis, the side rule on or off, congestion or the math mode build a new
crowd that keeps positions and velocities.

**Determinism check.** It restores a snapshot of the crowd into a shadow crowd on a pathfinder of its own, forwards every
mutating call to both and reports the differing agents and the largest position deviation, which must stay 0. A grid or
crowd rebuild ends it.
