import { BrickWall, ChevronUp, Dices, type LucideIcon, RotateCcw } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { MODES, type Mode, type ModeDescriptor } from '../theme.js';
import type { Scene } from './SceneSwitch.js';

interface PaintPanelProps {
  scene: Scene;
  mode: Mode;
  onMode: (mode: Mode) => void;
  /** True while the map holds a generated maze. */
  mazeActive: boolean;
  onToggleLabyrinth: () => void;
  onScatterWalls: () => void;
  /** Why scatter is disabled (no target, crowd scene), null while it can be used. */
  scatterHint?: string | null;
  /** Clears the map. */
  onReset: () => void;
}

/** Wall extras behind the wall button's popover. */
interface WallExtras {
  readonly mazeActive: boolean;
  readonly onToggleLabyrinth: () => void;
  readonly onScatterWalls: () => void;
  /** Why scatter is disabled (no target; the crowd scene has none to scatter around), null while it can be used. */
  readonly scatterHint: string | null;
}

const OBSTACLE_MODES = MODES.filter(m => m.type === 'obstacle');
/** Target and mob in the playground; goal (the selected group's) and start in the crowd scene, where mobs come from the groups. */
const OBJECT_MODES: Record<Scene, readonly ModeDescriptor[]> = {
  sandbox: MODES.filter(m => m.id === 'target' || m.id === 'mob'),
  crowds: MODES.filter(m => m.id === 'target' || m.id === 'start'),
};
const TERRAIN_MODES = MODES.filter(m => m.type === 'terrain');

/**
 * HUD bottom center: the tools that place and paint on the map, side by
 * side: objects (target and mobs, or goal and start), obstacles and terrain,
 * and reset at the end. The wall button opens a popover with the maze and
 * the scattered walls.
 */
export function PaintPanel({
  scene,
  mode,
  onMode,
  mazeActive,
  onToggleLabyrinth,
  onScatterWalls,
  scatterHint = null,
  onReset,
}: PaintPanelProps) {
  const extras: WallExtras = { mazeActive, onToggleLabyrinth, onScatterWalls, scatterHint };
  return (
    <section
      aria-label="Paint"
      className="absolute bottom-3.5 left-1/2 flex -translate-x-1/2 items-stretch gap-2.5 rounded-lg border border-border bg-panel/85 px-2.5 py-1.5 font-mono text-[11px] text-muted backdrop-blur-sm"
    >
      <PaintGroup
        label="Objects"
        modes={OBJECT_MODES[scene]}
        mode={mode}
        onMode={onMode}
        labelOf={m => (scene === 'crowds' && m.id === 'target' ? 'Goal' : m.label)}
      />
      <div className="w-px bg-divider" />
      <PaintGroup label="Obstacles" modes={OBSTACLE_MODES} mode={mode} onMode={onMode} wallExtras={extras} />
      <div className="w-px bg-divider" />
      <PaintGroup
        label="Terrain"
        modes={TERRAIN_MODES}
        mode={mode}
        onMode={onMode}
        labelOf={m => `${m.label} ${m.cost}`}
      />
      <div className="w-px bg-divider" />
      <div className="flex items-center">
        <PaintButton icon={RotateCcw} label="Reset" onClick={onReset} />
      </div>
    </section>
  );
}

function PaintGroup({
  label,
  modes,
  mode,
  onMode,
  labelOf = m => m.label,
  wallExtras,
}: {
  label: string;
  modes: readonly ModeDescriptor[];
  mode: Mode;
  onMode: (mode: Mode) => void;
  /** Button label of a mode; its own label by default. */
  labelOf?: (mode: ModeDescriptor) => string;
  wallExtras?: WallExtras;
}) {
  return (
    <div className="flex items-center">
      {/* no visible title: the dividers separate the groups, the label names them for assistive tech */}
      <div role="radiogroup" aria-label={label} className="flex gap-1">
        {modes.map(m => {
          const button = (
            <PaintButton
              key={m.id}
              active={mode === m.id}
              icon={m.icon}
              label={labelOf(m)}
              onClick={() => onMode(m.id)}
            />
          );
          return m.id === 'obstacle' && wallExtras ? (
            <WallWithExtras key={m.id} extras={wallExtras}>
              {button}
            </WallWithExtras>
          ) : (
            button
          );
        })}
      </div>
    </div>
  );
}

/**
 * The wall button with a corner trigger for its popover: maze on/off and
 * scattered walls. Closes on a click outside, on Escape and after an action.
 */
function WallWithExtras({ extras, children }: { extras: WallExtras; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const act = (fn: () => void) => () => {
    fn();
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative">
      {children}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label="More wall tools: maze, scatter"
        title="Maze, scatter"
        className={`absolute top-0.5 right-0.5 rounded p-0.5 hover:text-fg ${open || extras.mazeActive ? 'text-fg' : 'text-muted'}`}
      >
        <ChevronUp size={11} className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <fieldset
          id={popoverId}
          aria-label="Wall tools"
          className="absolute bottom-full left-0 m-0 mb-3 flex min-w-0 gap-1 rounded-lg border border-border bg-panel/95 p-1.5 backdrop-blur-sm"
        >
          <PaintButton active={extras.mazeActive} icon={Dices} label="Maze" onClick={act(extras.onToggleLabyrinth)} />
          <PaintButton
            icon={BrickWall}
            label="Scatter"
            onClick={act(extras.onScatterWalls)}
            disabled={extras.scatterHint !== null}
            title={extras.scatterHint ?? undefined}
          />
        </fieldset>
      )}
    </div>
  );
}

function PaintButton({
  active,
  icon: Icon,
  label,
  onClick,
  disabled = false,
  title,
}: {
  /** Pressed state; omitted for one-shot actions. */
  active?: boolean;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string | undefined;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      {...(active !== undefined ? { 'aria-pressed': active } : {})}
      className={`flex w-16 flex-col items-center gap-1 rounded-lg border px-1 py-1.5 transition-colors duration-150 ${
        active ? 'border-border-strong bg-bg text-fg' : 'border-transparent text-muted hover:bg-bg/60 hover:text-fg'
      } disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted`}
    >
      <Icon size={18} strokeWidth={1.75} />
      <span className="whitespace-nowrap text-[11px]">{label}</span>
    </button>
  );
}
