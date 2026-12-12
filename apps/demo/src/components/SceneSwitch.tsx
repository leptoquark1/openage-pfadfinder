import type { ReactNode } from 'react';
import { Shapes, Users } from 'lucide-react';

export type Scene = 'sandbox' | 'crowds';

interface SceneSwitchProps {
  scene: Scene;
  onScene: (scene: Scene) => void;
  crowdBehaviour: boolean;
  onCrowdBehaviour: (enabled: boolean) => void;
}

const SCENES = [
  { id: 'sandbox', label: 'Sandbox', icon: Shapes },
  { id: 'crowds', label: 'Crowds', icon: Users },
] as const;

const BEHAVIOURS = [
  { crowd: false, label: 'Default' },
  { crowd: true, label: 'Crowd' },
] as const;

export function SceneSwitch({ scene, onScene, crowdBehaviour, onCrowdBehaviour }: SceneSwitchProps) {
  return (
    <div className="absolute top-3.5 left-3.5 flex flex-col gap-1 rounded-lg border border-border bg-panel/85 p-1 font-mono text-xs text-muted backdrop-blur-sm">
      <div role="radiogroup" aria-label="Scene" className="flex">
        {SCENES.map(({ id, label, icon: Icon }) => (
          <SwitchButton key={id} active={scene === id} onClick={() => onScene(id)}>
            <Icon size={16} strokeWidth={1.75} />
            {label}
          </SwitchButton>
        ))}
      </div>
      {scene === 'sandbox' && (
        <div className="flex flex-col gap-0.5 pt-3 text-[10px]">
          <span id="behavior-label" className="px-1 pb-1">
            Pathfinding
          </span>
          <div
            role="radiogroup"
            aria-labelledby="behavior-label"
            className="flex rounded-md border border-border bg-bg p-0.5"
          >
            {BEHAVIOURS.map(({ crowd, label }) => (
              <SwitchButton
                key={label}
                active={crowdBehaviour === crowd}
                compact
                onClick={() => onCrowdBehaviour(crowd)}
              >
                {label}
              </SwitchButton>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface SwitchButtonProps {
  active: boolean;
  compact?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function SwitchButton({ active, compact = false, onClick, children }: SwitchButtonProps) {
  const size = compact ? 'px-2 py-0.5' : 'px-3 py-1.5';
  const highlight = compact ? 'bg-border-strong text-fg' : 'bg-bg text-fg';
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex flex-1 items-center justify-center gap-2 rounded-md ${size} transition-colors duration-150 ${
        active ? highlight : 'text-muted hover:text-fg'
      }`}
    >
      {children}
    </button>
  );
}
