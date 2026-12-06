import { Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CrowdScene } from '../world/scene.js';

const CUSTOMIZED_POLL_MS = 500;

export function ShareButton({ scene, onShare }: { scene: CrowdScene; onShare: () => void }) {
  const [customized, setCustomized] = useState(() => scene.isCustomized());

  useEffect(() => {
    const id = setInterval(() => setCustomized(scene.isCustomized()), CUSTOMIZED_POLL_MS);
    return () => clearInterval(id);
  }, [scene]);

  return (
    <button
      type="button"
      onClick={onShare}
      className={`flex items-center gap-2 rounded-lg border bg-panel/85 px-3 backdrop-blur-sm transition-colors duration-150 ${
        customized
          ? 'animate-share-highlight border-mob/60 text-mob hover:border-mob motion-reduce:animate-none'
          : 'border-border text-muted hover:text-fg'
      }`}
    >
      <Share2 size={16} strokeWidth={1.75} />
      Share
    </button>
  );
}
