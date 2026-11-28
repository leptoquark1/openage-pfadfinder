import { ChevronDown, ChevronRight } from 'lucide-react';

interface CollapseHeaderProps {
  /** Title in capitals, e.g. "LEGEND". */
  title: string;
  open: boolean;
  onToggle: () => void;
  /** What the button collapses, for its accessible label, e.g. "legend". */
  subject: string;
}

/** Title button of a collapsible HUD panel: chevron and title, toggles the panel's content. */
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
