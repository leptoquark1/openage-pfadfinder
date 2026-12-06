import type { CrowdSettings } from '../../world/crowd.js';
import {
  AGENT_RADIUS,
  Agent,
  Arrow,
  CENTER_X,
  CENTER_Y,
  Frame,
  type Illustrate,
  Ring,
  percent,
  Target,
  TimelineFrame,
  WIDTH,
} from './primitives.js';

const GOLDEN_ANGLE = 2.39996;

const NEIGHBOR_CANDIDATES = Array.from({ length: 32 }, (_, index) => ({
  distance: 0.6 + index * 0.29,
  angle: index * GOLDEN_ANGLE,
}));

function neighbors({ options: { simulation } }: CrowdSettings) {
  const scale = 2.8;
  const inRange = NEIGHBOR_CANDIDATES.filter(candidate => candidate.distance <= simulation.neighborRadius);
  const considered = inRange.slice(0, simulation.maxNeighbors);
  const at = ({ distance, angle }: { distance: number; angle: number }) => ({
    x: CENTER_X + Math.cos(angle) * distance * scale,
    y: CENTER_Y + Math.sin(angle) * distance * scale,
  });
  return (
    <Frame
      grid={{ size: scale, centerX: CENTER_X, centerY: CENTER_Y }}
      caption={`Considers the ${considered.length} nearest of ${inRange.length} agents within ${simulation.neighborRadius} cells.`}
    >
      <Ring x={CENTER_X} y={CENTER_Y} radius={simulation.neighborRadius * scale} className="fill-mob/5 stroke-mob" />
      {considered.map(candidate => (
        <line
          key={candidate.angle}
          x1={CENTER_X}
          y1={CENTER_Y}
          x2={at(candidate).x}
          y2={at(candidate).y}
          className="stroke-mob/50"
          strokeWidth={0.4}
        />
      ))}
      {NEIGHBOR_CANDIDATES.map((candidate, index) => (
        <Agent
          key={candidate.angle}
          {...at(candidate)}
          radius={1.2}
          className={index < considered.length ? 'fill-mob' : 'fill-muted/40'}
        />
      ))}
      <Agent x={CENTER_X} y={CENTER_Y} radius={1.8} className="fill-fg" />
    </Frame>
  );
}

function arrivalRadius({ options: { simulation } }: CrowdSettings) {
  const scale = 25;
  const reach = simulation.arrivalRadius * scale;
  return (
    <Frame
      grid={{ size: scale, centerX: CENTER_X, centerY: CENTER_Y }}
      caption={`ARRIVED once the agent center is within ${simulation.arrivalRadius} cells of its target.`}
    >
      <Ring x={CENTER_X} y={CENTER_Y} radius={reach} className="fill-target/10 stroke-target" dashed={false} />
      <Arrow x1={8} y1={CENTER_Y} x2={CENTER_X - reach} y2={CENTER_Y} className="text-mob/50" dashed />
      <Target x={CENTER_X} y={CENTER_Y} />
      <Agent x={CENTER_X - reach} y={CENTER_Y} radius={AGENT_RADIUS * scale} />
    </Frame>
  );
}

function arrivalChainGap({ options: { simulation } }: CrowdSettings) {
  const scale = 25;
  const restingX = 30;
  const body = AGENT_RADIUS * scale;
  const grid = { size: scale, centerX: restingX, centerY: CENTER_Y };
  if (simulation.arrivalChainGap === 0) {
    return (
      <Frame grid={grid} caption="Off: agents arrive only within the arrival radius of their own target.">
        <Target x={restingX} y={CENTER_Y} />
        <Agent x={restingX} y={CENTER_Y} radius={body} className="fill-muted" />
        <Agent x={WIDTH - 20} y={CENTER_Y} radius={body} />
      </Frame>
    );
  }
  const moverX = restingX + 2 * body + simulation.arrivalChainGap * scale;
  return (
    <Frame
      grid={grid}
      caption={`ARRIVED within ${simulation.arrivalChainGap} cells of an agent already resting at the same goal.`}
    >
      <Target x={restingX} y={CENTER_Y} />
      <Agent x={restingX} y={CENTER_Y} radius={body} className="fill-muted" />
      <Ring x={restingX} y={CENTER_Y} radius={moverX - restingX} className="fill-none stroke-mob/60" />
      <Arrow x1={WIDTH - 8} y1={CENTER_Y} x2={moverX + body} y2={CENTER_Y} className="text-mob/50" />
      <Agent x={moverX} y={CENTER_Y} radius={body} />
      <path
        d={`M${restingX + body} ${CENTER_Y - body - 3}v2M${moverX - body} ${CENTER_Y - body - 3}v2M${restingX + body} ${CENTER_Y - body - 2}H${moverX - body}`}
        className="stroke-fg"
        strokeWidth={0.5}
      />
    </Frame>
  );
}

function stuckDistance({ options: { simulation } }: CrowdSettings) {
  const scale = 12;
  return (
    <Frame
      grid={{ size: scale, centerX: CENTER_X, centerY: CENTER_Y }}
      caption={`STUCK with less than ${simulation.stuckDistance} cells of progress in ${simulation.stuckTime} s.`}
    >
      <Ring
        x={CENTER_X}
        y={CENTER_Y}
        radius={simulation.stuckDistance * scale}
        className="fill-obstacle/10 stroke-obstacle"
      />
      <path
        d={`M${CENTER_X} ${CENTER_Y}l3 -2l-4 -1l2 4l-3 -2l4 -1l-1 3`}
        className="fill-none stroke-mob"
        strokeWidth={0.6}
      />
      <Agent x={CENTER_X} y={CENTER_Y} radius={AGENT_RADIUS * scale} />
    </Frame>
  );
}

function stuckTime({ options: { simulation } }: CrowdSettings) {
  return (
    <TimelineFrame
      caption={`STUCK after ${simulation.stuckTime} s with less than ${simulation.stuckDistance} cells of progress.`}
      max={10}
      unit="s"
      value={simulation.stuckTime}
    />
  );
}

function overlap({ options: { overlap } }: CrowdSettings) {
  const scale = 80;
  const body = AGENT_RADIUS * scale;
  const initialDepth = body;
  const remainingShare = (1 - overlap.stiffness) ** overlap.iterations;
  const distanceAt = (depth: number) => 2 * body - depth;
  const pair = (distance: number) => [CENTER_X - distance / 2, CENTER_X + distance / 2] as const;
  const [initialLeft, initialRight] = pair(distanceAt(initialDepth));
  const [left, right] = pair(distanceAt(initialDepth * remainingShare));
  const caption =
    overlap.iterations === 0
      ? '0 passes: overlaps stay until the solvers separate the agents.'
      : `${overlap.iterations} passes at stiffness ${overlap.stiffness} remove ${percent(1 - remainingShare)} of a pair overlap per tick.`;
  return (
    <Frame grid={{ size: scale, centerX: CENTER_X, centerY: CENTER_Y }} caption={caption}>
      <Ring x={initialLeft} y={CENTER_Y} radius={body} className="fill-none stroke-muted/60" />
      <Ring x={initialRight} y={CENTER_Y} radius={body} className="fill-none stroke-muted/60" />
      <Agent x={left} y={CENTER_Y} radius={body} className="fill-mob/50" />
      <Agent x={right} y={CENTER_Y} radius={body} className="fill-mob/50" />
    </Frame>
  );
}

export const SIMULATION_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  neighborRadius: neighbors,
  maxNeighbors: neighbors,
  arrivalRadius,
  arrivalChainGap,
  stuckDistance,
  stuckTime,
};

export const OVERLAP_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  iterations: overlap,
  stiffness: overlap,
};
