import type { ReactNode } from 'react';
import { CROWD_TIMESTEP, type CrowdSettings } from '../../world/crowd.js';
import { CELL_SIZE, MOB_RADIUS, MOB_SPEED_MAX, MOB_SPEED_MIN } from '../../world/world.js';

export type Illustrate = (settings: CrowdSettings) => ReactNode;

export const WIDTH = 120;
export const HEIGHT = 60;
export const CENTER_X = WIDTH / 2;
export const CENTER_Y = HEIGHT / 2;
export const DASH = '2 1.5';
export const AGENT_RADIUS = MOB_RADIUS / CELL_SIZE;
export const TYPICAL_SPEED = (MOB_SPEED_MIN + MOB_SPEED_MAX) / 2 / CELL_SIZE;

export const round = (value: number, digits = 2) => Number(value.toFixed(digits));
export const percent = (share: number) => `${Math.round(share * 100)} %`;
export const ticksAsSeconds = (ticks: number) => round(ticks * CROWD_TIMESTEP);

export interface CellGrid {
  readonly size: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly width?: number;
}

function gridLines(end: number, center: number, size: number): number[] {
  const first = center + (Math.ceil(-center / size - 0.5) + 0.5) * size;
  return Array.from({ length: Math.max(0, Math.floor((end - first) / size) + 1) }, (_, index) => first + index * size);
}

function Grid({ size, centerX, centerY, width = WIDTH }: CellGrid) {
  const vertical = gridLines(width, centerX, size).map(x => `M${x} 0V${HEIGHT}`);
  const horizontal = gridLines(HEIGHT, centerY, size).map(y => `M0 ${y}H${width}`);
  return <path d={[...vertical, ...horizontal].join('')} className="stroke-muted/15" strokeWidth={0.3} />;
}

export function Frame({ caption, grid, children }: { caption: string; grid?: CellGrid; children: ReactNode }) {
  return (
    <figure className="flex flex-col gap-0.5">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full rounded border border-border bg-bg"
        role="img"
        aria-label={caption}
      >
        {grid && <Grid {...grid} />}
        {children}
      </svg>
      <figcaption className="text-[10px] leading-tight">{caption}</figcaption>
    </figure>
  );
}

export function Agent({
  x,
  y,
  radius,
  className = 'fill-mob/80',
}: {
  x: number;
  y: number;
  radius: number;
  className?: string;
}) {
  return <circle cx={x} cy={y} r={radius} className={className} />;
}

export function Ring({
  x,
  y,
  radius,
  className,
  dashed = true,
}: {
  x: number;
  y: number;
  radius: number;
  className: string;
  dashed?: boolean;
}) {
  return (
    <circle
      cx={x}
      cy={y}
      r={Math.max(0, radius)}
      className={className}
      strokeWidth={0.6}
      strokeDasharray={dashed ? DASH : undefined}
    />
  );
}

export function Target({ x, y, size = 3 }: { x: number; y: number; size?: number }) {
  return (
    <path
      d={`M${x - size} ${y}H${x + size}M${x} ${y - size}V${y + size}`}
      className="stroke-target"
      strokeWidth={0.8}
    />
  );
}

export function Arrow({
  x1,
  y1,
  x2,
  y2,
  className = 'text-mob',
  dashed = false,
}: {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  className?: string;
  dashed?: boolean;
}) {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length < 0.5) {
    return null;
  }
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.min(2.5, length / 2);
  const corner = (offset: number) => `${x2 - head * Math.cos(angle + offset)} ${y2 - head * Math.sin(angle + offset)}`;
  return (
    <g className={className}>
      <line
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke="currentColor"
        strokeWidth={0.6}
        strokeDasharray={dashed ? DASH : undefined}
      />
      <path d={`M${x2} ${y2}L${corner(0.45)}L${corner(-0.45)}Z`} fill="currentColor" />
    </g>
  );
}

export function Label({
  x,
  y,
  anchor = 'start',
  children,
}: {
  x: number;
  y: number;
  anchor?: 'start' | 'middle' | 'end';
  children: ReactNode;
}) {
  return (
    <text x={x} y={y} textAnchor={anchor} className="fill-muted text-[5px]">
      {children}
    </text>
  );
}

const AXIS_START = 10;
const AXIS_END = WIDTH - 10;
const MAX_PERIODIC_MARKS = 200;

export function TimelineFrame({
  caption,
  max,
  unit,
  value,
  periodic = false,
}: {
  caption: string;
  max: number;
  unit: string;
  value: number;
  periodic?: boolean;
}) {
  const toAxis = (time: number) => AXIS_START + (Math.min(time, max) / max) * (AXIS_END - AXIS_START);
  const markCount = periodic && value > 0 ? Math.min(MAX_PERIODIC_MARKS, Math.floor(max / value)) : 0;
  return (
    <Frame caption={caption}>
      <line
        x1={AXIS_START}
        y1={CENTER_Y}
        x2={AXIS_END}
        y2={CENTER_Y}
        className="stroke-border-strong"
        strokeWidth={1.5}
      />
      {periodic ? (
        Array.from({ length: markCount + 1 }, (_, index) => index * value).map(time => (
          <line
            key={time}
            x1={toAxis(time)}
            y1={CENTER_Y - 4}
            x2={toAxis(time)}
            y2={CENTER_Y + 4}
            className="stroke-mob"
            strokeWidth={0.6}
          />
        ))
      ) : (
        <line x1={AXIS_START} y1={CENTER_Y} x2={toAxis(value)} y2={CENTER_Y} className="stroke-mob" strokeWidth={1.5} />
      )}
      <Label x={AXIS_START} y={CENTER_Y + 10}>
        0
      </Label>
      <Label x={AXIS_END} y={CENTER_Y + 10} anchor="end">
        {`${max} ${unit}`}
      </Label>
    </Frame>
  );
}

const PLOT_LEFT = 14;
const PLOT_RIGHT = WIDTH - 6;
const PLOT_TOP = 6;
const PLOT_BOTTOM = HEIGHT - 10;

export type Point = readonly [number, number];

export interface PlotSeries {
  readonly points: readonly Point[];
  readonly className: string;
}

export const sample = (fn: (x: number) => number, xMax: number, count = 120): Point[] =>
  Array.from({ length: count + 1 }, (_, index) => {
    const x = (index / count) * xMax;
    return [x, fn(x)];
  });

export function PlotFrame({
  caption,
  xMax,
  yMax,
  xUnit,
  series,
  xMarks = [],
  yMarks = [],
}: {
  caption: string;
  xMax: number;
  yMax: number;
  xUnit: string;
  series: readonly PlotSeries[];
  xMarks?: readonly number[];
  yMarks?: readonly number[];
}) {
  const toX = (x: number) => PLOT_LEFT + (Math.min(Math.max(x, 0), xMax) / xMax) * (PLOT_RIGHT - PLOT_LEFT);
  const toY = (y: number) => PLOT_BOTTOM - (Math.min(Math.max(y, 0), yMax) / yMax) * (PLOT_BOTTOM - PLOT_TOP);
  return (
    <Frame caption={caption}>
      <path
        d={`M${PLOT_LEFT} ${PLOT_TOP}V${PLOT_BOTTOM}H${PLOT_RIGHT}`}
        className="fill-none stroke-border-strong"
        strokeWidth={0.6}
      />
      {xMarks.map(x => (
        <line
          key={`x${x}`}
          x1={toX(x)}
          y1={PLOT_TOP}
          x2={toX(x)}
          y2={PLOT_BOTTOM}
          className="stroke-target/70"
          strokeWidth={0.5}
          strokeDasharray={DASH}
        />
      ))}
      {yMarks.map(y => (
        <line
          key={`y${y}`}
          x1={PLOT_LEFT}
          y1={toY(y)}
          x2={PLOT_RIGHT}
          y2={toY(y)}
          className="stroke-target/70"
          strokeWidth={0.5}
          strokeDasharray={DASH}
        />
      ))}
      {series.map(({ points, className }) => (
        <polyline
          key={className}
          points={points.map(([x, y]) => `${toX(x)},${toY(y)}`).join(' ')}
          className={`fill-none ${className}`}
          strokeWidth={0.8}
        />
      ))}
      <Label x={PLOT_LEFT - 2} y={PLOT_TOP + 2} anchor="end">
        {yMax}
      </Label>
      <Label x={PLOT_LEFT} y={PLOT_BOTTOM + 7}>
        0
      </Label>
      <Label x={PLOT_RIGHT} y={PLOT_BOTTOM + 7} anchor="end">
        {`${xMax} ${xUnit}`}
      </Label>
    </Frame>
  );
}
