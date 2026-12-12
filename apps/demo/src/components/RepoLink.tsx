import { FolderGit2, Heart } from 'lucide-react';

export const GITHUB_USER = 'leptoquark1';
export const REPO_NAME = 'openage-pfadfinder';

export const COMPACT_LABEL =
  'ml-2 overflow-x-clip whitespace-nowrap transition-[max-width,margin] duration-300 compact:ml-0 compact:max-w-0 compact:group-hover:ml-2 compact:group-hover:max-w-80 compact:group-focus-within:ml-2 compact:group-focus-within:max-w-80';

export function RepoLink() {
  return (
    <a
      href={`https://github.com/${GITHUB_USER}/${REPO_NAME}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${GITHUB_USER} / ${REPO_NAME} on GitHub`}
      className="group flex items-center rounded-lg border border-border bg-panel/85 px-3 py-2 text-muted backdrop-blur-sm"
    >
      <FolderGit2 size={14} strokeWidth={1.75} aria-hidden="true" className="group-hover:hidden" />
      <Heart
        size={14}
        strokeWidth={1.75}
        aria-hidden="true"
        className="hidden animate-pulse text-red-600 group-hover:inline"
      />
    </a>
  );
}
