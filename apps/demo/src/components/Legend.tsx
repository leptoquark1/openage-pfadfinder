import { type LucideIcon, MouseLeft, MouseRight } from 'lucide-react';
import { useState } from 'react';
import { COLORS, TERRAIN_COLORS, TrampIcon } from '../theme.js';
import { TERRAINS } from '../world/terrain.js';
import { CollapseHeader } from './CollapseHeader.js';

const ACTIONS: { label: string; icon: LucideIcon }[] = [
  { icon: MouseLeft, label: 'Place Object' },
  { icon: MouseRight, label: 'Remove Object' },
];

const ITEMS: { color: string; label: string; dashed?: boolean; collapse?: boolean; icon?: LucideIcon }[] = [
  { color: COLORS.target, label: 'Target' },
  { color: COLORS.mob, label: 'Mob' },
  { color: COLORS.yielding, label: 'Mob stepping aside' },
  { color: COLORS.obstacle, label: 'Obstacle' },
  { color: COLORS.obstacleMoving, label: 'Tramp', icon: TrampIcon },
  { color: COLORS.obstacleMoving, label: 'Patrol Obstacle', dashed: true, collapse: true },
  { color: COLORS.flowStrong, label: 'Flow-Field' },
];

const TERRAIN_ITEMS = TERRAINS.map(t => ({ color: TERRAIN_COLORS[t.id], label: t.label, cost: t.cost }));

function LegendSectionTitle({ label }: { label: string }) {
  return (
    <div className="mb-2 font-bold">
      <span className="border-b border-divider text-section pl-0.5 pb-1">{label}:</span>
    </div>
  );
}

export function Legend() {
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-label="Legend"
      className="flex flex-col gap-1 rounded-lg border border-border bg-panel/85 px-3 py-2 backdrop-blur-sm text-[11px] text-muted font-mono max-w-96"
    >
      <CollapseHeader title="LEGEND" subject="legend" open={open} onToggle={() => setOpen(!open)} />
      {open && <LegendContent />}
    </section>
  );
}

function LegendContent() {
  return (
    <>
      <LegendSectionTitle label="Actions" />

      <div className="flex flex-row gap-3.5">
        {ACTIONS.map(action => (
          <span key={action.label} className="flex flex-row gap-1.5 items-center justify-center">
            <action.icon className="inline-block font-mono text-[11px]" size={18} strokeWidth={1.75} /> {action.label}
          </span>
        ))}
      </div>

      <div className="mb-3"></div>

      <LegendSectionTitle label="Identifiers" />

      <div className="flex flex-row gap-3.5 flex-wrap">
        {ITEMS.map(item => (
          <div key={item.label} className="flex items-center justify-center gap-1.5">
            {item.icon ? (
              <item.icon size={16} strokeWidth={2} color={item.color} />
            ) : item.dashed ? (
              <span
                className={`inline-block size-4 border-t-2 border-dashed${item.collapse ? ' h-1' : ''}`}
                style={{ borderColor: item.color }}
              />
            ) : (
              <span
                className={`inline-block size-4 rounded-[3px]${item.collapse ? ' h-1' : ''}`}
                style={{ background: item.color }}
              />
            )}
            <span className="font-mono">{item.label}</span>
          </div>
        ))}
      </div>

      <div className="mb-3"></div>

      <LegendSectionTitle label="Terrain (cost per cell)" />

      <div className="flex flex-row gap-3.5 flex-wrap">
        <div className="flex items-center justify-center gap-1.5">
          <span className="inline-block size-4 rounded-[3px] border border-border-strong" />
          <span className="font-mono">Ground 1</span>
        </div>
        {TERRAIN_ITEMS.map(item => (
          <div key={item.label} className="flex items-center justify-center gap-1.5">
            <span className="inline-block size-4 rounded-[3px] opacity-60" style={{ background: item.color }} />
            <span className="font-mono">
              {item.label} {item.cost}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}
