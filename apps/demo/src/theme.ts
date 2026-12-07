import type { LucideIcon } from 'lucide-react';
import { Circle, createLucideIcon, Flag, Mountain, Square, Target } from 'lucide-react';
import { TERRAINS, type TerrainId } from './world/terrain.js';

/**
 * Design tokens, derived from the grid/flow-field vocabulary of the domain.
 * Canvas drawing reads these directly; the JSX uses the matching Tailwind
 * theme colors declared in `index.css` — keep both in sync.
 */
export const COLORS = {
  primary: '#4fd1c5',
  secondary: '#F5A623',
  bg: '#0D1114',
  panel: '#14181C',
  border: '#242A30',
  borderStrong: '#333B43',
  textPrimary: '#E7EBEE',
  textSecondary: '#8A95A1',
  grid: '#1B2126',
  sector: '#242A30',
  target: '#F5A623',
  mob: '#4FD1C5',
  yielding: '#A78BFA',
  obstacle: '#FB7185',
  obstacleMoving: '#FDBA74',
  flow: '#2A3138',
  flowStrong: '#3E4954',
  ground: '#2A343D',
  cliff: '#A07E63',
  contour: '#3A4754',
  slab: '#1A2026',
  // Performance panel — inside the frame budget, close to it, over it.
  perfGood: '#3FBF7F',
  perfWarn: '#F5A623',
  perfBad: '#E5484D',
} as const;

/** Preview colors — green for valid placements of modes without a legend color, red when a placement fails. */
export const PREVIEW_OK = '#3FBF7F';
export const PREVIEW_OK_FILL = 'rgba(63, 191, 127, 0.02)';
export const PREVIEW_BAD = '#E5484D';
export const PREVIEW_BAD_FILL = 'rgba(229, 72, 77, 0.18)';

/** Opacity of the terrain fill, low enough to keep the flow strokes readable. */
export const TERRAIN_ALPHA = 0.32;

/** Fill of each terrain on the canvas, drawn translucent under the flow field. */
export const TERRAIN_COLORS: Record<TerrainId, string> = {
  sand: '#D9B26F',
  forest: '#3E9A5C',
  mud: '#9A6B43',
  swamp: '#7C8A3A',
};

export const TERRAIN_ICON_ALPHA = 0.4;

export const TERRAIN_ICON_PATHS: Record<TerrainId, readonly string[]> = {
  sand: [
    'M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0',
    'M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0',
    'M16 17h4',
    'M4 13h4',
  ],
  forest: [
    'M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0',
    'M7 16v6',
    'M13 19v3',
    'M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5',
  ],
  mud: [
    'M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05',
    'M12.56 6.6A11 11 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97',
  ],
  swamp: ['M2 12q2.5 2 5 0t5 0 5 0 5 0', 'M2 19q2.5 2 5 0t5 0 5 0 5 0', 'M2 5q2.5 2 5 0t5 0 5 0 5 0'],
};

const TERRAIN_ICONS = Object.fromEntries(
  TERRAINS.map(t => [
    t.id,
    createLucideIcon(
      t.id,
      TERRAIN_ICON_PATHS[t.id].map((d): ['path', { d: string; key: string }] => ['path', { d, key: d }]),
    ),
  ]),
) as Record<TerrainId, LucideIcon>;

export const PatrolIcon = createLucideIcon('patrol', [
  ['circle', { cx: '12', cy: '12', r: '10', fill: 'currentColor', fillOpacity: 0.2, key: 'disc' }],
  ['path', { d: 'M8 16 16 8M11.5 8H16v4.5M12.5 16H8v-4.5', key: 'arrows' }],
]);

export const TrampIcon = createLucideIcon('tramp', [
  ['circle', { cx: '12', cy: '12', r: '10', fill: 'currentColor', fillOpacity: 0.2, key: 'disc' }],
  ['circle', { cx: '15.2', cy: '8.8', r: '2.6', fill: 'currentColor', stroke: 'none', key: 'dot' }],
]);

export type Mode =
  | 'target'
  | 'start'
  | 'mob'
  | 'obstacle'
  | 'movingObstacle'
  | 'patrolObstacle'
  | 'elevation'
  | TerrainId;
export type ModeType = 'target' | 'spawn' | 'obstacle' | 'terrain' | 'elevation';

export interface ModeDescriptor {
  readonly id: Mode;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly type: ModeType;
  /** Cell cost the mode paints — terrain modes only. */
  readonly cost?: number;
  readonly color?: string;
}

export const MODES: ModeDescriptor[] = [
  { id: 'target', label: 'Target', icon: Target, type: 'target', color: COLORS.target },
  { id: 'start', label: 'Start', icon: Flag, type: 'target' },
  { id: 'mob', label: 'Mob', icon: Circle, type: 'spawn', color: COLORS.mob },
  { id: 'obstacle', label: 'Wall', icon: Square, type: 'obstacle', color: COLORS.obstacle },
  { id: 'movingObstacle', label: 'Tramp', icon: TrampIcon, type: 'obstacle', color: COLORS.obstacleMoving },
  { id: 'patrolObstacle', label: 'Patrol', icon: PatrolIcon, type: 'obstacle', color: COLORS.obstacleMoving },
  ...TERRAINS.map(t => ({
    id: t.id,
    label: t.label,
    icon: TERRAIN_ICONS[t.id],
    type: 'terrain' as const,
    cost: t.cost,
    color: TERRAIN_COLORS[t.id],
  })),
  { id: 'elevation', label: 'Brush', icon: Mountain, type: 'elevation', color: COLORS.cliff },
];

/** The terrain a mode paints, or null when it paints none. */
export function terrainOfMode(mode: Mode | null): TerrainId | null {
  return TERRAINS.some(t => t.id === mode) ? (mode as TerrainId) : null;
}
