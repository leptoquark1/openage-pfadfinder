import type { CrowdSettings } from '../../world/crowd.js';
import {
  AGENT_RADIUS,
  Agent,
  Arrow,
  CENTER_Y,
  DASH,
  Frame,
  HEIGHT,
  type Illustrate,
  Ring,
  Target,
  TimelineFrame,
  ticksAsSeconds,
  WIDTH,
} from './primitives.js';

const WAITING_REQUESTS = 40;

function braking(slowRadius: number) {
  const scale = 12;
  const targetX = 100;
  const distances = [6, 4.5, 3, 1.8, 0.9];
  const caption =
    slowRadius === 0 ? '0: full speed up to the target.' : `Brakes linearly within ${slowRadius} cells of the target.`;
  return (
    <Frame grid={{ size: scale, centerX: targetX, centerY: CENTER_Y }} caption={caption}>
      <Ring x={targetX} y={CENTER_Y} radius={slowRadius * scale} className="fill-target/10 stroke-target" />
      {distances.map(distance => {
        const x = targetX - distance * scale;
        const speedShare = slowRadius > 0 ? Math.min(1, distance / slowRadius) : 1;
        return (
          <g key={distance}>
            <Agent x={x} y={CENTER_Y} radius={AGENT_RADIUS * scale} />
            <Arrow x1={x} y1={CENTER_Y - 5} x2={x + 8 * speedShare} y2={CENTER_Y - 5} />
          </g>
        );
      })}
      <Target x={targetX} y={CENTER_Y} />
    </Frame>
  );
}

function planBudget(maxPlansPerTick: number) {
  const ticks = Math.ceil(WAITING_REQUESTS / maxPlansPerTick);
  const columnWidth = Math.min(12, (WIDTH - 16) / ticks);
  const rowHeight = Math.min(6, (HEIGHT - 16) / maxPlansPerTick);
  return (
    <Frame
      caption={`${WAITING_REQUESTS} waiting route requests take ${ticks} ticks at ${maxPlansPerTick} plans per tick.`}
    >
      {Array.from({ length: WAITING_REQUESTS }, (_, request) => ({
        tick: Math.floor(request / maxPlansPerTick),
        row: request % maxPlansPerTick,
      })).map(({ tick, row }) => (
        <rect
          key={`${tick},${row}`}
          x={8 + tick * columnWidth}
          y={HEIGHT - 8 - (row + 1) * rowHeight}
          width={columnWidth * 0.75}
          height={rowHeight * 0.75}
          className={tick % 2 === 0 ? 'fill-mob' : 'fill-mob/40'}
        />
      ))}
    </Frame>
  );
}

function retry(retryInterval: number) {
  return (
    <TimelineFrame
      caption={
        retryInterval === 0
          ? 'Retries unreachable goals on every tick.'
          : `Retries unreachable goals every ${retryInterval} ticks (${ticksAsSeconds(retryInterval)} s).`
      }
      max={200}
      unit="ticks"
      value={retryInterval}
      periodic
    />
  );
}

function lookahead({ options: { flowRoute } }: CrowdSettings) {
  const scale = 3.5;
  const start = { x: 6, y: HEIGHT - 4 };
  const route = Array.from({ length: 49 }, (_, steps) => {
    const stepsUp = Math.floor(steps / 3);
    return { x: start.x + (steps - stepsUp) * scale, y: start.y - stepsUp * scale };
  });
  const aim = route[flowRoute.lookahead]!;
  return (
    <Frame
      grid={{ size: scale, centerX: start.x, centerY: start.y }}
      caption={`Aims at the furthest of the next ${flowRoute.lookahead} route cells in straight sight.`}
    >
      {route.map((cell, index) => (
        <rect
          key={`${cell.x},${cell.y}`}
          x={cell.x - 1.2}
          y={cell.y - 1.2}
          width={2.4}
          height={2.4}
          className={index <= flowRoute.lookahead ? 'fill-mob/40' : 'fill-muted/25'}
        />
      ))}
      <line x1={start.x} y1={start.y} x2={aim.x} y2={aim.y} className="stroke-mob" strokeWidth={0.6} />
      <Target x={aim.x} y={aim.y} size={2} />
      <Agent x={start.x} y={start.y} radius={1.6} className="fill-fg" />
    </Frame>
  );
}

function waypointRadius({ options: { path } }: CrowdSettings) {
  const scale = 25;
  const waypoints = [
    { x: 22.5, y: 42.5 },
    { x: 47.5, y: 17.5 },
    { x: 97.5, y: 42.5 },
  ] as const;
  const [from, reached, next] = waypoints;
  const reach = path.waypointRadius * scale;
  const approach = Math.hypot(reached.x - from.x, reached.y - from.y);
  const agent = {
    x: reached.x - ((reached.x - from.x) / approach) * reach,
    y: reached.y - ((reached.y - from.y) / approach) * reach,
  };
  const toNext = Math.hypot(next.x - agent.x, next.y - agent.y);
  return (
    <Frame
      grid={{ size: scale, centerX: from.x, centerY: from.y }}
      caption={`Heads for the next waypoint once within ${path.waypointRadius} cells of the current one.`}
    >
      <polyline
        points={waypoints.map(({ x, y }) => `${x},${y}`).join(' ')}
        className="fill-none stroke-muted/50"
        strokeWidth={0.6}
        strokeDasharray={DASH}
      />
      {waypoints.slice(1).map(({ x, y }) => (
        <g key={x}>
          <Ring x={x} y={y} radius={reach} className="fill-target/10 stroke-target" dashed={false} />
          <Target x={x} y={y} size={2} />
        </g>
      ))}
      <Agent x={agent.x} y={agent.y} radius={AGENT_RADIUS * scale} />
      <Arrow
        x1={agent.x}
        y1={agent.y}
        x2={agent.x + ((next.x - agent.x) / toNext) * 14}
        y2={agent.y + ((next.y - agent.y) / toNext) * 14}
      />
    </Frame>
  );
}

function replanInterval({ options: { path } }: CrowdSettings) {
  return (
    <TimelineFrame
      caption={
        path.replanInterval === 0
          ? '0: no periodic replan; a blocked line still replans.'
          : `Replans every ${path.replanInterval} s; a blocked line replans earlier.`
      }
      max={10}
      unit="s"
      value={path.replanInterval}
      periodic
    />
  );
}

function routeTtl({ options: { flowRoute } }: CrowdSettings) {
  return (
    <TimelineFrame
      caption={`Drops a route nobody used for ${flowRoute.routeTtl} ticks (${ticksAsSeconds(flowRoute.routeTtl)} s).`}
      max={1000}
      unit="ticks"
      value={flowRoute.routeTtl}
    />
  );
}

export const FLOW_ROUTE_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  lookahead,
  slowRadius: ({ options }) => braking(options.flowRoute.slowRadius),
  maxPlansPerTick: ({ options }) => planBudget(options.flowRoute.maxPlansPerTick),
  retryInterval: ({ options }) => retry(options.flowRoute.retryInterval),
  routeTtl,
};

export const PATH_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  replanInterval,
  slowRadius: ({ options }) => braking(options.path.slowRadius),
  waypointRadius,
  maxPlansPerTick: ({ options }) => planBudget(options.path.maxPlansPerTick),
  retryInterval: ({ options }) => retry(options.path.retryInterval),
};
