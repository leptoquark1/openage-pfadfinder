import type { CrowdSettings } from '../../world/crowd.js';
import {
  AGENT_RADIUS,
  Agent,
  Arrow,
  CENTER_X,
  CENTER_Y,
  Frame,
  HEIGHT,
  type Illustrate,
  percent,
  Ring,
  Target,
  TimelineFrame,
  TYPICAL_SPEED,
  WIDTH,
} from './primitives.js';

const FOUR_NEIGHBORS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

function slotSpacing({ options: { slots } }: CrowdSettings) {
  const scale = 12;
  const rowHeight = (slots.spacing * Math.sqrt(3)) / 2;
  const rows = Math.ceil(HEIGHT / scale / 2 / rowHeight);
  const columns = Math.ceil(WIDTH / scale / 2 / slots.spacing) + 1;
  const lattice = Array.from({ length: 2 * rows + 1 }, (_, rowIndex) => rowIndex - rows).flatMap(row =>
    Array.from({ length: 2 * columns + 1 }, (_, columnIndex) => ({
      x: CENTER_X + ((columnIndex - columns) * slots.spacing + (Math.abs(row) % 2) * (slots.spacing / 2)) * scale,
      y: CENTER_Y + row * rowHeight * scale,
    })),
  );
  const byDistance = [...lattice].sort(
    (a, b) => Math.hypot(a.x - CENTER_X, a.y - CENTER_Y) - Math.hypot(b.x - CENTER_X, b.y - CENTER_Y),
  );
  const taken = new Set(byDistance.slice(0, 7));
  return (
    <Frame
      grid={{ size: scale, centerX: CENTER_X, centerY: CENTER_Y }}
      caption={`Slots ${slots.spacing} cells apart on a hexagonal lattice; nearer agents take inner slots.`}
    >
      {lattice.map(slot =>
        taken.has(slot) ? (
          <Agent key={`${slot.x},${slot.y}`} x={slot.x} y={slot.y} radius={AGENT_RADIUS * scale} />
        ) : (
          <Ring
            key={`${slot.x},${slot.y}`}
            x={slot.x}
            y={slot.y}
            radius={AGENT_RADIUS * scale}
            className="fill-none stroke-muted/50"
            dashed={false}
          />
        ),
      )}
      <Target x={CENTER_X} y={CENTER_Y} />
    </Frame>
  );
}

function searchRadius({ options: { slots } }: CrowdSettings) {
  const scale = 3.5;
  const columns = Math.floor(WIDTH / scale);
  const rows = Math.floor(HEIGHT / scale);
  const goal = { ne: Math.floor(columns / 2), se: Math.floor(rows / 2) };
  const wallColumn = goal.ne + 4;
  const wallRows = Array.from({ length: 9 }, (_, index) => goal.se - 5 + index);
  const isWall = (ne: number, se: number) => ne === wallColumn && wallRows.includes(se);
  const steps = new Map([[`${goal.ne},${goal.se}`, 0]]);
  const queue = [goal];
  for (const cell of queue) {
    const step = steps.get(`${cell.ne},${cell.se}`)!;
    if (step === slots.searchRadius) {
      continue;
    }
    for (const [dne, dse] of FOUR_NEIGHBORS) {
      const next = { ne: cell.ne + dne, se: cell.se + dse };
      const key = `${next.ne},${next.se}`;
      if (!isWall(next.ne, next.se) && !steps.has(key)) {
        steps.set(key, step + 1);
        queue.push(next);
      }
    }
  }
  return (
    <Frame
      grid={{ size: scale, centerX: (goal.ne + 0.5) * scale, centerY: (goal.se + 0.5) * scale }}
      caption={`Slots lie within ${slots.searchRadius} flood fill steps around walls from the goal cell.`}
    >
      {queue.map(({ ne, se }) => (
        <rect key={`${ne},${se}`} x={ne * scale} y={se * scale} width={scale} height={scale} className="fill-mob/25" />
      ))}
      {wallRows.map(se => (
        <rect key={se} x={wallColumn * scale} y={se * scale} width={scale} height={scale} className="fill-muted/60" />
      ))}
      <Target x={(goal.ne + 0.5) * scale} y={(goal.se + 0.5) * scale} size={2} />
    </Frame>
  );
}

function sideStepSpeed({ options: { stepAside } }: CrowdSettings) {
  const scale = 25;
  const body = AGENT_RADIUS * scale;
  const homeY = CENTER_Y - 8;
  const fullSpeed = 22;
  return (
    <Frame
      grid={{ size: scale, centerX: CENTER_X, centerY: homeY }}
      caption={`Steps aside at ${percent(stepAside.sideStepSpeed)} of its top speed.`}
    >
      <Arrow x1={8} y1={homeY - 10} x2={WIDTH - 8} y2={homeY - 10} className="text-muted" />
      <Ring x={CENTER_X} y={homeY} radius={body} className="fill-none stroke-muted/60" />
      <Arrow x1={CENTER_X + 8} y1={homeY} x2={CENTER_X + 8} y2={homeY + fullSpeed} className="text-muted/50" dashed />
      <Arrow x1={CENTER_X} y1={homeY} x2={CENTER_X} y2={homeY + fullSpeed * stepAside.sideStepSpeed} />
      <Agent x={CENTER_X} y={homeY} radius={body} />
    </Frame>
  );
}

function threat({ options: { stepAside } }: CrowdSettings, caption: string) {
  const scale = 3.5;
  const parked = { x: CENTER_X, y: CENTER_Y };
  const reach = stepAside.horizon * TYPICAL_SPEED * scale;
  const movers = [
    { x: CENTER_X - 3 * scale, y: CENTER_Y, dx: 1, dy: 0 },
    { x: CENTER_X + 4 * Math.SQRT2 * scale, y: CENTER_Y - 4 * Math.SQRT2 * scale, dx: -Math.SQRT1_2, dy: Math.SQRT1_2 },
    { x: CENTER_X + 9 * scale, y: CENTER_Y + 4 * scale, dx: -1, dy: 0 },
  ];
  const threatening = (mover: (typeof movers)[number]) =>
    Math.hypot(mover.x - parked.x, mover.y - parked.y) <= stepAside.lookRadius * scale &&
    Math.hypot(mover.x - parked.x, mover.y - parked.y) <= reach &&
    mover.dx * (parked.x - mover.x) + mover.dy * (parked.y - mover.y) > 0 &&
    Math.abs(mover.dx * (parked.y - mover.y) - mover.dy * (parked.x - mover.x)) < 1;
  const yields = movers.some(threatening);
  return (
    <Frame grid={{ size: scale, centerX: CENTER_X, centerY: CENTER_Y }} caption={caption}>
      <Ring x={parked.x} y={parked.y} radius={stepAside.lookRadius * scale} className="fill-mob/5 stroke-mob/60" />
      {movers.map(mover => (
        <g key={mover.x}>
          <Arrow
            x1={mover.x}
            y1={mover.y}
            x2={mover.x + mover.dx * reach}
            y2={mover.y + mover.dy * reach}
            className={threatening(mover) ? 'text-obstacle' : 'text-muted/60'}
          />
          <Agent x={mover.x} y={mover.y} radius={1.4} className="fill-muted" />
        </g>
      ))}
      <Agent x={parked.x} y={parked.y} radius={1.8} className={yields ? 'fill-obstacle' : 'fill-mob'} />
    </Frame>
  );
}

function threatInflate({ options: { stepAside } }: CrowdSettings) {
  const scale = 25;
  const body = AGENT_RADIUS * scale;
  const parkedX = 85;
  const moverY = CENTER_Y - 2.4 * body;
  const corridor = 2 * body * stepAside.inflate;
  const hit = Math.abs(moverY - CENTER_Y) < corridor;
  return (
    <Frame
      grid={{ size: scale, centerX: parkedX, centerY: CENTER_Y }}
      caption={`Tests the mover's course with bodies ${stepAside.inflate}× wider${hit ? ': yields.' : ': stays.'}`}
    >
      <rect x={20} y={moverY - corridor} width={WIDTH - 20} height={2 * corridor} className="fill-mob/10" />
      <Arrow x1={20} y1={moverY} x2={WIDTH - 6} y2={moverY} className="text-muted" dashed />
      <Ring x={20} y={moverY} radius={body * stepAside.inflate} className="fill-none stroke-mob/60" />
      <Agent x={20} y={moverY} radius={body} className="fill-muted" />
      <Agent x={parkedX} y={CENTER_Y} radius={body} className={hit ? 'fill-obstacle' : 'fill-mob'} />
    </Frame>
  );
}

function homeTolerance({ options: { stepAside } }: CrowdSettings) {
  const scale = 25;
  const reach = stepAside.homeTolerance * scale;
  return (
    <Frame
      grid={{ size: scale, centerX: CENTER_X, centerY: CENTER_Y }}
      caption={`Rests again within ${stepAside.homeTolerance} cells of its home.`}
    >
      <Arrow x1={CENTER_X} y1={HEIGHT - 4} x2={CENTER_X} y2={CENTER_Y + reach} className="text-mob/50" dashed />
      <Agent x={CENTER_X} y={CENTER_Y + reach} radius={AGENT_RADIUS * scale} className="fill-mob/30" />
      <Ring x={CENTER_X} y={CENTER_Y} radius={reach} className="fill-mob/10 stroke-mob" dashed={false} />
      <Target x={CENTER_X} y={CENTER_Y} />
    </Frame>
  );
}

export const SLOT_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  spacing: slotSpacing,
  searchRadius,
};

export const STEP_ASIDE_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  sideStepSpeed,
  returnDelay: ({ options: { stepAside } }) => (
    <TimelineFrame
      caption={`Returns home after ${stepAside.returnDelay} s without a threat.`}
      max={5}
      unit="s"
      value={stepAside.returnDelay}
    />
  ),
  horizon: settings =>
    threat(settings, `Yields to movers reaching its spot within ${settings.options.stepAside.horizon} s.`),
  inflate: threatInflate,
  lookRadius: settings => threat(settings, `Looks for movers within ${settings.options.stepAside.lookRadius} cells.`),
  homeTolerance,
  giveUpTime: ({ options: { stepAside } }) => (
    <TimelineFrame
      caption={`Settles where it is after ${stepAside.giveUpTime} s without getting closer to an occupied home.`}
      max={20}
      unit="s"
      value={stepAside.giveUpTime}
    />
  ),
};
