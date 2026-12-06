import type { LucideIcon } from 'lucide-react';
import {
  createLucideIcon,
  Circle,
  Droplets,
  Flag,
  Footprints,
  Square,
  Target,
  Trees,
  WavesHorizontal,
} from 'lucide-react';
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
  // Performance panel — inside the frame budget, close to it, over it.
  perfGood: '#3FBF7F',
  perfWarn: '#F5A623',
  perfBad: '#E5484D',
} as const;

/** Fill of each terrain on the canvas, drawn translucent under the flow field. */
export const TERRAIN_COLORS: Record<TerrainId, string> = {
  sand: '#D9B26F',
  forest: '#3E9A5C',
  mud: '#9A6B43',
  swamp: '#7C8A3A',
};

const TERRAIN_ICONS: Record<TerrainId, LucideIcon> = {
  sand: Footprints,
  forest: Trees,
  mud: Droplets,
  swamp: WavesHorizontal,
};

export const PatrolIcon = createLucideIcon('patrol', [
  ['circle', { cx: '12', cy: '12', r: '10', fill: 'currentColor', fillOpacity: 0.2 }],
  ['path', { d: 'M8 16 16 8M11.5 8H16v4.5M12.5 16H8v-4.5' }],
]);

export const TrampIcon = createLucideIcon('tramp', [
  ['circle', { cx: '12', cy: '12', r: '10', fill: 'currentColor', fillOpacity: 0.2 }],
  ['circle', { cx: '15.2', cy: '8.8', r: '2.6', fill: 'currentColor', stroke: 'none' }],
]);

export type Mode = 'target' | 'start' | 'mob' | 'obstacle' | 'movingObstacle' | 'patrolObstacle' | TerrainId;
export type ModeType = 'target' | 'spawn' | 'obstacle' | 'terrain';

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
];

/** The terrain a mode paints, or null when it paints none. */
export function terrainOfMode(mode: Mode): TerrainId | null {
  return TERRAINS.some(t => t.id === mode) ? (mode as TerrainId) : null;
}
