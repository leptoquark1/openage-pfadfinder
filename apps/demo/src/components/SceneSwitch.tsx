import { Shapes, Users } from 'lucide-react';
import type { ReactNode } from 'react';

export type Scene = 'sandbox' | 'crowds';

interface SceneSwitchProps {
  scene: Scene;
  onScene: (scene: Scene) => void;
  children?: ReactNode;
}

const SCENES = [
  { id: 'sandbox', label: 'Sandbox', icon: Shapes },
  { id: 'crowds', label: 'Crowds', icon: Users },
] as const;

export function SceneSwitch({ scene, onScene, children }: SceneSwitchProps) {
  return (
    <div className="absolute top-3.5 left-3.5 flex gap-1.5 font-mono text-xs text-muted">
      <div
        role="radiogroup"
        aria-label="Scene"
        className="flex rounded-lg border border-border bg-panel/85 p-1 backdrop-blur-sm"
      >
        {SCENES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={scene === id}
            onClick={() => onScene(id)}
            className={`flex items-center gap-2 rounded-md px-3 py-1.5 transition-colors duration-150 ${
              scene === id ? 'bg-bg text-fg' : 'text-muted hover:text-fg'
            }`}
          >
            <Icon size={16} strokeWidth={1.75} />
            {label}
          </button>
        ))}
      </div>
      {children}
    </div>
  );
}
