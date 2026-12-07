import { BrickWall, ChevronUp, Dices, Eraser, type LucideIcon, MountainSnow, RotateCcw } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { MODES, type Mode, type ModeDescriptor } from '../theme.js';
import type { Scene } from './SceneSwitch.js';

interface PaintPanelProps {
  scene: Scene;
  mode: Mode | null;
  onMode: (mode: Mode) => void;
  mazeActive: boolean;
  onToggleLabyrinth: () => void;
  onScatterWalls: () => void;
  scatterHint?: string | null;
  onGenerateHills: () => void;
  onFlattenGround: () => void;
  onReset: () => void;
}

interface ExtraTool {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly onClick: () => void;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly title?: string | undefined;
}

interface ToolExtras {
  readonly mode: Mode;
  readonly ariaLabel: string;
  readonly title: string;
  readonly groupLabel: string;
  readonly highlighted: boolean;
  readonly tools: readonly ExtraTool[];
}

const OBSTACLE_MODES = MODES.filter(m => m.type === 'obstacle');
const OBJECT_MODES: Record<Scene, readonly ModeDescriptor[]> = {
  sandbox: MODES.filter(m => m.id === 'target' || m.id === 'mob'),
  crowds: MODES.filter(m => m.id === 'target' || m.id === 'start'),
};
const TERRAIN_MODES = MODES.filter(m => m.type === 'terrain');
const ELEVATION_MODES = MODES.filter(m => m.type === 'elevation');

export function PaintPanel({
  scene,
  mode,
  onMode,
  mazeActive,
  onToggleLabyrinth,
  onScatterWalls,
  scatterHint = null,
  onGenerateHills,
  onFlattenGround,
  onReset,
}: PaintPanelProps) {
  const wallExtras: ToolExtras = {
    mode: 'obstacle',
    ariaLabel: 'More wall tools: maze, scatter',
    title: 'Maze, scatter',
    groupLabel: 'Wall tools',
    highlighted: mazeActive,
    tools: [
      { icon: Dices, label: 'Maze', onClick: onToggleLabyrinth, active: mazeActive },
      {
        icon: BrickWall,
        label: 'Scatter',
        onClick: onScatterWalls,
        disabled: scatterHint !== null,
        title: scatterHint ?? undefined,
      },
    ],
  };
  const elevationExtras: ToolExtras = {
    mode: 'elevation',
    ariaLabel: 'More elevation tools: hills, flatten',
    title: 'Hills, flatten',
    groupLabel: 'Elevation tools',
    highlighted: false,
    tools: [
      { icon: MountainSnow, label: 'Hills', onClick: onGenerateHills },
      { icon: Eraser, label: 'Flatten', onClick: onFlattenGround },
    ],
  };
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
      <PaintGroup label="Obstacles" modes={OBSTACLE_MODES} mode={mode} onMode={onMode} extras={wallExtras} />
      <div className="w-px bg-divider" />
      <PaintGroup
        label="Terrain"
        modes={TERRAIN_MODES}
        mode={mode}
        onMode={onMode}
        labelOf={m => `${m.label} ${m.cost}`}
      />
      <div className="w-px bg-divider" />
      <PaintGroup label="Elevation" modes={ELEVATION_MODES} mode={mode} onMode={onMode} extras={elevationExtras} />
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
  extras,
}: {
  label: string;
  modes: readonly ModeDescriptor[];
  mode: Mode | null;
  onMode: (mode: Mode) => void;
  labelOf?: (mode: ModeDescriptor) => string;
  extras?: ToolExtras;
}) {
  return (
    <div className="flex items-center">
      <div role="radiogroup" aria-label={label} className="flex gap-1">
        {modes.map(m => {
          const button = (
            <PaintButton
              key={m.id}
              active={mode === m.id}
              icon={m.icon}
              color={m.color}
              label={labelOf(m)}
              onClick={() => onMode(m.id)}
            />
          );
          return m.id === extras?.mode ? (
            <ToolWithExtras key={m.id} extras={extras}>
              {button}
            </ToolWithExtras>
          ) : (
            button
          );
        })}
      </div>
    </div>
  );
}

function ToolWithExtras({ extras, children }: { extras: ToolExtras; children: ReactNode }) {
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
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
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
        aria-label={extras.ariaLabel}
        title={extras.title}
        className={`absolute top-0.5 right-0.5 rounded p-0.5 hover:text-fg ${open || extras.highlighted ? 'text-fg' : 'text-muted'}`}
      >
        <ChevronUp size={11} className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <fieldset
          id={popoverId}
          aria-label={extras.groupLabel}
          className="absolute bottom-full left-0 m-0 mb-3 flex min-w-0 gap-1 rounded-lg border border-border bg-panel/95 p-1.5 backdrop-blur-sm"
        >
          {extras.tools.map(tool => (
            <PaintButton
              key={tool.label}
              {...(tool.active !== undefined ? { active: tool.active } : {})}
              icon={tool.icon}
              label={tool.label}
              onClick={act(tool.onClick)}
              disabled={tool.disabled ?? false}
              title={tool.title}
            />
          ))}
        </fieldset>
      )}
    </div>
  );
}

function PaintButton({
  active,
  icon: Icon,
  color,
  label,
  onClick,
  disabled = false,
  title,
}: {
  active?: boolean;
  icon: LucideIcon;
  color?: string | undefined;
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
      <Icon size={18} strokeWidth={1.75} color={color} />
      <span className="whitespace-nowrap text-[11px]">{label}</span>
    </button>
  );
}
