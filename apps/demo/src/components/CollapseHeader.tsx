import { ChevronUp, type LucideIcon } from 'lucide-react';

interface CollapseHeaderProps {
  title: string;
  icon: LucideIcon;
  open: boolean;
  onToggle: () => void;
  subject: string;
}

export function CollapseHeader({ title, icon: Icon, open, onToggle, subject }: CollapseHeaderProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={open ? `Collapse ${subject}` : `Expand ${subject}`}
      className={`flex items-center rounded text-[10px] tracking-[0.08em] text-section hover:text-fg ${open ? 'mb-1 self-start pl-2' : 'size-full justify-center'}`}
    >
      <ChevronUp
        size={12}
        className={`absolute top-1 left-1 opacity-0 transition group-hover:opacity-100 group-has-focus-visible:opacity-100 ${open ? 'rotate-135' : '-rotate-45'}`}
      />
      {open ? title : <Icon size={16} />}
    </button>
  );
}
