import { Shapes, Users } from 'lucide-react';

/** The two maps of the demo: the free playground and the crowd simulation. */
export type Scene = 'sandbox' | 'crowds';

interface SceneSwitchProps {
  scene: Scene;
  onScene: (scene: Scene) => void;
}

const SCENES = [
  { id: 'sandbox', label: 'Sandbox', icon: Shapes },
  { id: 'crowds', label: 'Crowds', icon: Users },
] as const;

/** HUD top left: switches between the two maps; the segmented control is the HUD element itself. */
export function SceneSwitch({ scene, onScene }: SceneSwitchProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Scene"
      className="absolute top-3.5 left-3.5 flex rounded-lg border border-border bg-panel/85 p-1 font-mono text-xs text-muted backdrop-blur-sm"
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
  );
}
