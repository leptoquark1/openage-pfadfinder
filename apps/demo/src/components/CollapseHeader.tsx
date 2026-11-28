import { ChevronDown, ChevronRight } from 'lucide-react';

interface CollapseHeaderProps {
  title: string;
  open: boolean;
  onToggle: () => void;
  subject: string;
}

export function CollapseHeader({ title, open, onToggle, subject }: CollapseHeaderProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={open ? `Collapse ${subject}` : `Expand ${subject}`}
      className={`flex items-center gap-1 self-start rounded text-[10px] tracking-[0.08em] text-section hover:text-fg${open ? ' mb-1' : ''}`}
    >
      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      {title}
    </button>
  );
}
