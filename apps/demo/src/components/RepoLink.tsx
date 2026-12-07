import { FolderGit2, Heart } from 'lucide-react';

const GITHUB_USER = 'leptoquark1';
const REPO_NAME = 'openage-pfadfinder';

export const COMPACT_LABEL =
  'ml-2 overflow-x-clip whitespace-nowrap transition-[max-width,margin] duration-300 compact:ml-0 compact:max-w-0 compact:group-hover:ml-2 compact:group-hover:max-w-80 compact:group-focus-within:ml-2 compact:group-focus-within:max-w-80';

export const HIDDEN_WHILE_REPO_LINK_EXPANDS =
  'transition-[color,border-color,opacity,display] transition-discrete duration-200 [transition-delay:0s,0s,300ms,300ms] compact:starting:opacity-0 compact:peer-hover:hidden compact:peer-hover:opacity-0 compact:peer-hover:delay-0 compact:peer-focus-within:hidden compact:peer-focus-within:opacity-0 compact:peer-focus-within:delay-0';

const linkClass =
  'text-fg group-hover:text-red-200 underline-offset-2 hover:underline decoration-red-600 underline-offset-4 ';

/** Credits badge: GitHub user and repository of the library. */
export function RepoLink() {
  return (
    <div className="flex items-start rounded-lg border border-border bg-panel/85 px-3 py-2 font-mono text-[11px] text-muted backdrop-blur-sm group peer">
      <FolderGit2 size={14} strokeWidth={1.75} aria-hidden="true" className="group-hover:hidden" />
      <Heart
        size={14}
        strokeWidth={1.75}
        aria-hidden="true"
        className="hidden group-hover:inline text-red-600 animate-pulse"
      />
      <span className={COMPACT_LABEL}>
        <a className={linkClass} href={`https://github.com/${GITHUB_USER}`} target="_blank" rel="noopener noreferrer">
          {GITHUB_USER}
        </a>
        {' / '}
        <a
          className={linkClass}
          href={`https://github.com/${GITHUB_USER}/${REPO_NAME}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {REPO_NAME}
        </a>
      </span>
    </div>
  );
}
