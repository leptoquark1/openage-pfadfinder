import type { CrowdOptionValues, CrowdSettings } from '../../world/crowd.js';
import {
  AGENT_RADIUS,
  Agent,
  Arrow,
  CENTER_Y,
  DASH,
  Frame,
  type Illustrate,
  PlotFrame,
  percent,
  Ring,
  round,
  sample,
  TimelineFrame,
  TYPICAL_SPEED,
  WIDTH,
} from './primitives.js';

const sideSign = ({ sideRule }: CrowdSettings) => (sideRule === 'left' ? -1 : 1);
const sideName = (settings: CrowdSettings) => (sideSign(settings) === 1 ? 'right' : 'left');
const otherSideName = (settings: CrowdSettings) => (sideSign(settings) === 1 ? 'left' : 'right');

function relaxationTime({ options: { socialForce } }: CrowdSettings) {
  return (
    <PlotFrame
      caption={`Velocity reaches 63 % of the preferred velocity after ${socialForce.relaxationTime} s.`}
      xMax={3}
      yMax={1}
      xUnit="s"
      series={[{ points: sample(t => 1 - Math.exp(-t / socialForce.relaxationTime), 3), className: 'stroke-mob' }]}
      xMarks={[socialForce.relaxationTime]}
    />
  );
}

function avoidance(caption: (powerLaw: CrowdOptionValues['powerLaw']) => string): Illustrate {
  return ({ options: { powerLaw } }) => {
    const force = (tau: number) => {
      if (tau > powerLaw.horizon) {
        return 0;
      }
      const saturated = Math.max(tau, powerLaw.tauMin);
      return Math.min(powerLaw.maxForce, (powerLaw.strength * Math.exp(-saturated / powerLaw.tau0)) / saturated ** 2);
    };
    return (
      <PlotFrame
        caption={caption(powerLaw)}
        xMax={6}
        yMax={40}
        xUnit="s to collision"
        series={[{ points: sample(force, 6, 240), className: 'stroke-mob' }]}
        xMarks={[powerLaw.tauMin, powerLaw.horizon]}
        yMarks={[powerLaw.maxForce]}
      />
    );
  };
}

function separation({ options: { separation } }: CrowdSettings, caption: string) {
  const scale = 25;
  const body = AGENT_RADIUS * scale;
  const leftX = 40;
  const gapShare = 0.4;
  const rightX = leftX + 2 * body + gapShare * separation.range * scale;
  const push = separation.strength * (1 - gapShare);
  return (
    <Frame grid={{ size: scale, centerX: leftX, centerY: CENTER_Y }} caption={caption}>
      <Ring
        x={leftX}
        y={CENTER_Y}
        radius={2 * body + separation.range * scale}
        className="fill-obstacle/5 stroke-obstacle/70"
      />
      <Agent x={leftX} y={CENTER_Y} radius={body} />
      <Agent x={rightX} y={CENTER_Y} radius={body} />
      <Arrow x1={leftX} y1={CENTER_Y} x2={leftX - body - push * 1.5} y2={CENTER_Y} className="text-obstacle" />
      <Arrow x1={rightX} y1={CENTER_Y} x2={rightX + body + push * 1.5} y2={CENTER_Y} className="text-obstacle" />
    </Frame>
  );
}

function counterFlowScene(settings: CrowdSettings, caption: string, showCone: boolean) {
  const { sideRule } = settings.options;
  const scale = 12;
  const body = AGENT_RADIUS * scale;
  const agentX = 25;
  const neighborX = 90;
  const turn = Math.atan(sideRule.strength) * sideSign(settings);
  const cone = (sideRule.angle * Math.PI) / 180;
  const coneRadius = 22;
  const coneEdge = (sign: number) =>
    `${neighborX - Math.cos(cone) * coneRadius} ${CENTER_Y + sign * Math.sin(cone) * coneRadius}`;
  return (
    <Frame grid={{ size: scale, centerX: agentX, centerY: CENTER_Y }} caption={caption}>
      {showCone && (
        <path
          d={`M${neighborX} ${CENTER_Y}L${coneEdge(-1)}A${coneRadius} ${coneRadius} 0 0 0 ${coneEdge(1)}Z`}
          className="fill-mob/10 stroke-mob/50"
          strokeWidth={0.5}
        />
      )}
      <Arrow x1={agentX} y1={CENTER_Y} x2={agentX + 24} y2={CENTER_Y} className="text-muted/60" dashed />
      <Arrow x1={agentX} y1={CENTER_Y} x2={agentX + Math.cos(turn) * 24} y2={CENTER_Y + Math.sin(turn) * 24} />
      <Agent x={agentX} y={CENTER_Y} radius={body} className="fill-fg" />
      <Arrow x1={neighborX} y1={CENTER_Y} x2={neighborX - 18} y2={CENTER_Y} className="text-muted" />
      <Agent x={neighborX} y={CENTER_Y} radius={body} className="fill-muted" />
    </Frame>
  );
}

function sideStrength(settings: CrowdSettings) {
  const degrees = round((Math.atan(settings.options.sideRule.strength) * 180) / Math.PI, 0);
  return counterFlowScene(settings, `Turns up to ${degrees}° to the ${sideName(settings)} in counter-flow.`, false);
}

function sideAngle(settings: CrowdSettings) {
  return counterFlowScene(
    settings,
    `Counter-flow: a neighbor heading within ${settings.options.sideRule.angle}° of the opposite direction.`,
    true,
  );
}

function sideHorizon({ options: { sideRule } }: CrowdSettings) {
  return (
    <TimelineFrame
      caption={`Reacts to counter-flow less than ${sideRule.horizon} s from collision; the sooner, the stronger.`}
      max={6}
      unit="s"
      value={sideRule.horizon}
    />
  );
}

function sideInflate({ options: { sideRule } }: CrowdSettings) {
  const scale = 25;
  const body = AGENT_RADIUS * scale;
  const agentX = 25;
  const neighborX = 95;
  const corridor = 2 * body * sideRule.inflate;
  return (
    <Frame
      grid={{ size: scale, centerX: agentX, centerY: CENTER_Y }}
      caption={`Tests collisions with bodies ${sideRule.inflate}× wider.`}
    >
      <rect
        x={agentX}
        y={CENTER_Y - corridor}
        width={neighborX - agentX}
        height={2 * corridor}
        className="fill-mob/10"
      />
      {[agentX, neighborX].map(x => (
        <g key={x}>
          <Ring x={x} y={CENTER_Y} radius={body * sideRule.inflate} className="fill-none stroke-mob/60" />
          <Agent x={x} y={CENTER_Y} radius={body} className={x === agentX ? 'fill-fg' : 'fill-muted'} />
        </g>
      ))}
    </Frame>
  );
}

function sideLateral(settings: CrowdSettings) {
  const { sideRule } = settings.options;
  const scale = 25;
  const body = AGENT_RADIUS * scale;
  const sign = sideSign(settings);
  const agentX = 20;
  const band = sideRule.lateral * 2 * body;
  const biasedOffset = band / 2;
  const naturalOffset = band + body;
  return (
    <Frame
      grid={{ size: scale, centerX: agentX, centerY: CENTER_Y }}
      caption={`Neighbors already ${sideRule.lateral}× the combined radius to the ${sideName(settings)} pass without bias.`}
    >
      <rect
        x={agentX}
        y={sign === 1 ? CENTER_Y : CENTER_Y - band}
        width={WIDTH - agentX}
        height={band}
        className="fill-mob/10"
      />
      <line x1={agentX} y1={CENTER_Y} x2={WIDTH} y2={CENTER_Y} className="stroke-muted/40" strokeWidth={0.4} />
      <Arrow x1={agentX} y1={CENTER_Y} x2={agentX + 18} y2={CENTER_Y} />
      <Agent x={agentX} y={CENTER_Y} radius={body} className="fill-fg" />
      {[
        { x: 70, y: CENTER_Y + sign * biasedOffset, className: 'fill-mob/70' },
        { x: 100, y: CENTER_Y + sign * naturalOffset, className: 'fill-muted' },
      ].map(neighbor => (
        <g key={neighbor.x}>
          <Arrow x1={neighbor.x} y1={neighbor.y} x2={neighbor.x - 14} y2={neighbor.y} className="text-muted" />
          <Agent {...neighbor} radius={body} />
        </g>
      ))}
    </Frame>
  );
}

function overtake(settings: CrowdSettings) {
  const { sideRule } = settings.options;
  const scale = 12;
  const body = AGENT_RADIUS * scale;
  const sign = sideSign(settings);
  const slowerShare = 0.5;
  const overtaken = sideRule.overtake && slowerShare < sideRule.overtakeBelow;
  const agentX = 15;
  const slowerX = 70;
  const fullSpeed = 30;
  return (
    <Frame
      grid={{ size: scale, centerX: agentX, centerY: CENTER_Y }}
      caption={`Overtakes agents slower than ${percent(sideRule.overtakeBelow)} of its own speed on the ${otherSideName(settings)}.`}
    >
      <path
        d={
          overtaken
            ? `M${agentX} ${CENTER_Y}C${slowerX - 30} ${CENTER_Y} ${slowerX - 20} ${CENTER_Y - sign * 12} ${slowerX} ${CENTER_Y - sign * 12}S${slowerX + 30} ${CENTER_Y} ${WIDTH} ${CENTER_Y}`
            : `M${agentX} ${CENTER_Y}H${slowerX - 2 * body}`
        }
        className="fill-none stroke-mob/50"
        strokeWidth={0.6}
        strokeDasharray={DASH}
      />
      <Arrow x1={agentX} y1={CENTER_Y + 6} x2={agentX + fullSpeed} y2={CENTER_Y + 6} />
      <line
        x1={agentX + fullSpeed * sideRule.overtakeBelow}
        y1={CENTER_Y + 3}
        x2={agentX + fullSpeed * sideRule.overtakeBelow}
        y2={CENTER_Y + 9}
        className="stroke-target"
        strokeWidth={0.6}
      />
      <Agent x={agentX} y={CENTER_Y} radius={body} className="fill-fg" />
      <Arrow
        x1={slowerX}
        y1={CENTER_Y + 6}
        x2={slowerX + fullSpeed * slowerShare}
        y2={CENTER_Y + 6}
        className="text-muted"
      />
      <Agent x={slowerX} y={CENTER_Y} radius={body} className="fill-muted" />
    </Frame>
  );
}

function orcaTimeHorizon({ options: { orca } }: CrowdSettings) {
  const scale = 18;
  const originX = 14;
  const neighborDistance = 1.2;
  const combinedRadius = 2 * AGENT_RADIUS;
  const center = neighborDistance / orca.timeHorizon;
  const radius = combinedRadius / orca.timeHorizon;
  const sinLeg = combinedRadius / neighborDistance;
  const cosLeg = Math.sqrt(1 - sinLeg ** 2);
  const tangent = Math.sqrt(center ** 2 - radius ** 2) * scale;
  const far = 200;
  const legPoint = (distance: number, sign: number) =>
    `${originX + cosLeg * distance} ${CENTER_Y + sign * sinLeg * distance}`;
  const preferred = TYPICAL_SPEED * scale;
  const collides = TYPICAL_SPEED >= center - radius;
  return (
    <Frame
      grid={{ size: scale, centerX: originX + scale / 2, centerY: CENTER_Y + scale / 2 }}
      caption={`Shaded velocities (cells/s) hit the neighbor within ${orca.timeHorizon} s.`}
    >
      <path
        d={`M${legPoint(far, 1)}L${legPoint(tangent, 1)}A${radius * scale} ${radius * scale} 0 0 1 ${legPoint(tangent, -1)}L${legPoint(far, -1)}Z`}
        className="fill-obstacle/20 stroke-obstacle/70"
        strokeWidth={0.5}
      />
      <Arrow
        x1={originX}
        y1={CENTER_Y}
        x2={originX + preferred}
        y2={CENTER_Y}
        className={collides ? 'text-obstacle' : 'text-mob'}
      />
      <Agent x={originX} y={CENTER_Y} radius={1.6} className="fill-fg" />
    </Frame>
  );
}

function orcaObstacleTimeHorizon({ options: { orca } }: CrowdSettings) {
  const scale = 6;
  const agent = { x: 10, y: 6.5 };
  const reach = AGENT_RADIUS + orca.obstacleTimeHorizon * TYPICAL_SPEED;
  const blocked = [...Array.from({ length: 20 }, (_, ne) => ({ ne, se: 1 })), { ne: 15, se: 2 }, { ne: 15, se: 3 }];
  const nearestDistance = ({ ne, se }: { ne: number; se: number }) =>
    Math.hypot(agent.x - Math.min(Math.max(agent.x, ne), ne + 1), agent.y - Math.min(Math.max(agent.y, se), se + 1));
  const inReach = blocked.filter(cell => orca.obstacleTimeHorizon > 0 && nearestDistance(cell) < reach);
  const caption =
    orca.obstacleTimeHorizon === 0
      ? '0: walls act only through the wall collision.'
      : `${inReach.length} blocked cells within ${round(reach)} cells add obstacle lines.`;
  return (
    <Frame grid={{ size: scale, centerX: agent.x * scale, centerY: agent.y * scale }} caption={caption}>
      {blocked.map(cell => (
        <rect
          key={`${cell.ne},${cell.se}`}
          x={cell.ne * scale}
          y={cell.se * scale}
          width={scale}
          height={scale}
          className={inReach.includes(cell) ? 'fill-obstacle/70' : 'fill-muted/30'}
        />
      ))}
      {orca.obstacleTimeHorizon > 0 && (
        <Ring
          x={agent.x * scale}
          y={agent.y * scale}
          radius={reach * scale}
          className="fill-obstacle/5 stroke-obstacle"
        />
      )}
      <Agent x={agent.x * scale} y={agent.y * scale} radius={AGENT_RADIUS * scale} className="fill-fg" />
    </Frame>
  );
}

export const SOCIAL_FORCE_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = { relaxationTime };

export const POWER_LAW_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  strength: avoidance(({ strength }) => `Avoidance grows with k = ${strength} as the time to collision shrinks.`),
  horizon: avoidance(({ horizon }) => `Ignores collisions more than ${horizon} s away.`),
  tau0: avoidance(({ tau0 }) => `The cutoff τ₀ = ${tau0} s fades distant collisions exponentially.`),
  tauMin: avoidance(({ tauMin }) => `Saturates below ${tauMin} s to collision.`),
  maxForce: avoidance(({ maxForce }) => `Caps the summed avoidance at ${maxForce}.`),
};

export const SEPARATION_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  range: settings =>
    separation(settings, `Pushes once the gap between bodies falls below ${settings.options.separation.range} cells.`),
  strength: settings =>
    separation(
      settings,
      `Push of ${settings.options.separation.strength} at contact, fading linearly to 0 at the range.`,
    ),
};

export const SIDE_RULE_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  strength: sideStrength,
  horizon: sideHorizon,
  inflate: sideInflate,
  angle: sideAngle,
  lateral: sideLateral,
  overtakeBelow: overtake,
};

export const ORCA_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  timeHorizon: orcaTimeHorizon,
  obstacleTimeHorizon: orcaObstacleTimeHorizon,
};
