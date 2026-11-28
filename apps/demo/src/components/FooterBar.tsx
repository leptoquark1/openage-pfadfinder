import { BookOpen } from 'lucide-react';
import { RepoLink } from './RepoLink.js';

const ITEM =
  'flex items-center gap-1.5 rounded-lg border bg-panel/85 px-3 py-2 font-mono text-[11px] backdrop-blur-sm transition-colors duration-150';

/** HUD bottom left: the credits and the link to the guide. */
export function FooterBar() {
  return (
    <div className="absolute bottom-3.5 left-3.5 flex items-stretch gap-2">
      <RepoLink />
      <a href={`${import.meta.env.BASE_URL}guide.html`} className={`${ITEM} border-border text-muted hover:text-fg`}>
        <BookOpen size={14} strokeWidth={1.75} aria-hidden="true" />
        Guide
      </a>
    </div>
  );
}
