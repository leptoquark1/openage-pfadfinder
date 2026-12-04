import type { LucideIcon } from 'lucide-react';
import { Crosshair, Eye, Route } from 'lucide-react';

interface ViewPanelProps {
  showFlow: boolean;
  onShowFlow: (show: boolean) => void;
  showTraces: boolean;
  onShowTraces: (show: boolean) => void;
  showAnchors: boolean;
  onShowAnchors: (show: boolean) => void;
  /** Hint line, e.g. that mobs have no path. Hidden when empty. */
  status: string;
}

/**
 * HUD top right: what the canvas draws (flow fields, mob traces, targets
 * and homes) as buttons floating on their own, and the playground's hints
 * below them.
 */
export function ViewPanel({
  showFlow,
  onShowFlow,
  showTraces,
  onShowTraces,
  showAnchors,
  onShowAnchors,
  status,
}: ViewPanelProps) {
  return (
    <div className="absolute top-3.5 right-3.5 flex flex-col items-end gap-1.5 font-mono text-[11px]">
      <fieldset aria-label="View" className="m-0 flex min-w-0 gap-1.5 border-0 p-0">
        <ViewToggle active={showFlow} icon={Eye} label="Flow" onClick={() => onShowFlow(!showFlow)} />
        <ViewToggle active={showTraces} icon={Route} label="Traces" onClick={() => onShowTraces(!showTraces)} />
        <ViewToggle active={showAnchors} icon={Crosshair} label="Targets" onClick={() => onShowAnchors(!showAnchors)} />
      </fieldset>
      {status && (
        <div
          className="rounded-lg border border-border bg-panel/85 px-3 py-1.5 text-obstacle backdrop-blur-sm"
          aria-live="polite"
        >
          {status}
        </div>
      )}
    </div>
  );
}

function ViewToggle({
  active,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex items-center gap-1.5 rounded-lg border bg-panel/85 px-3 py-2 backdrop-blur-sm transition-colors duration-150 ${
        active ? 'border-border-strong text-fg' : 'border-border text-muted hover:text-fg'
      }`}
    >
      <Icon size={14} strokeWidth={1.75} />
      {label}
    </button>
  );
}
