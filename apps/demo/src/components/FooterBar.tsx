import { BookOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import { COMPACT_LABEL, HIDDEN_WHILE_REPO_LINK_EXPANDS, RepoLink } from './RepoLink.js';

const ITEM = 'group flex items-center rounded-lg border bg-panel/85 px-3 py-2 font-mono text-[11px] backdrop-blur-sm';

export function FooterBar({ children }: { children: ReactNode }) {
  return (
    <div className="absolute bottom-3.5 left-3.5 flex items-stretch gap-2">
      <RepoLink />
      {children}
      <a
        href={`${import.meta.env.BASE_URL}guide.html`}
        className={`${ITEM} ${HIDDEN_WHILE_REPO_LINK_EXPANDS} border-border text-muted hover:text-fg`}
      >
        <BookOpen size={14} strokeWidth={1.75} aria-hidden="true" />
        <span className={COMPACT_LABEL}>Guide</span>
      </a>
    </div>
  );
}
