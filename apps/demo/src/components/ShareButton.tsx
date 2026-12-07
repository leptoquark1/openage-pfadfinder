import { Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { World } from '../world/world.js';
import { COMPACT_LABEL, HIDDEN_WHILE_REPO_LINK_EXPANDS } from './RepoLink.js';

const CUSTOMIZED_POLL_MS = 500;

export function ShareButton({ world, onShare }: { world: World; onShare: () => void }) {
  const [customized, setCustomized] = useState(() => world.isCustomized());

  useEffect(() => {
    const id = setInterval(() => setCustomized(world.isCustomized()), CUSTOMIZED_POLL_MS);
    return () => clearInterval(id);
  }, [world]);

  return (
    <button
      type="button"
      onClick={onShare}
      className={`group flex items-center rounded-lg border bg-panel/85 px-3 py-2 font-mono text-[11px] backdrop-blur-sm ${HIDDEN_WHILE_REPO_LINK_EXPANDS} ${
        customized
          ? 'animate-share-highlight border-mob/60 text-mob hover:border-mob motion-reduce:animate-none'
          : 'border-border text-muted hover:text-fg'
      }`}
    >
      <Share2 size={14} strokeWidth={1.75} aria-hidden="true" />
      <span className={COMPACT_LABEL}>Share</span>
    </button>
  );
}
