import { GripHorizontal } from 'lucide-react';
import { useCallback, useId, useState } from 'react';
import {
  CROWD_PRESETS,
  CROWD_SETTING_RANGES,
  type CrowdPreset,
  type CrowdSettings,
  DEFAULT_CROWD_SETTINGS,
  type GuidanceMode,
  matchingCrowdPreset,
  type SideSetting,
} from '../world/crowd.js';
import type { World } from '../world/world.js';
import { useDraggable } from './useDraggable.js';

interface CrowdPanelProps {
  world: World;
}

const ADVANCED_SLIDERS = [
  { key: 'avoidanceTau0', label: 'Avoidance decay', unit: 's' },
  { key: 'avoidanceMaxForce', label: 'Avoidance max force', unit: '' },
  { key: 'separationStrength', label: 'Separation strength', unit: '' },
  { key: 'sideStrength', label: 'Side strength', unit: '' },
  { key: 'sideHorizon', label: 'Side look-ahead', unit: 's' },
  { key: 'sideInflate', label: 'Side body scale', unit: '×' },
  { key: 'slowRadius', label: 'Braking radius', unit: 'cells' },
  { key: 'neighborRadius', label: 'Neighbor radius', unit: 'cells' },
  { key: 'maxNeighbors', label: 'Max neighbors', unit: '' },
  { key: 'relaxationTime', label: 'Relaxation time', unit: 's' },
  { key: 'arrivalRadius', label: 'Arrival radius', unit: 'cells' },
  { key: 'arrivalChainGap', label: 'Arrival chain gap', unit: 'cells' },
] as const;

const formatValue = (value: number, unit: string) => `${Number(value.toFixed(4))} ${unit}`.trim();

/**
 * HUD for the crowd parameters: side rule, guidance, avoidance, personal
 * space, replan interval and congestion, plus presets and, behind the
 * Advanced button, the remaining tuning values. Changes go straight to the world,
 * which applies them to the running simulation. Always shown in the crowd
 * scene; dragged by its title.
 */
export function CrowdPanel({ world }: CrowdPanelProps) {
  const [settings, setSettings] = useState<CrowdSettings>(() => world.getCrowdSettings());
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const advancedId = useId();
  const { panelRef, position, onDragStart } = useDraggable();

  const update = useCallback(
    (patch: Partial<CrowdSettings>) => {
      world.setCrowdSettings(patch);
      setSettings(world.getCrowdSettings());
    },
    [world],
  );

  return (
    <section
      ref={panelRef}
      aria-label="Crowd settings"
      // right edge, vertically centered, until dragged elsewhere
      className={`absolute flex max-h-[calc(100%-1.75rem)] w-64 flex-col gap-2.5 overflow-y-auto rounded-lg border border-border bg-panel/85 px-3 py-2 font-mono text-[11px] text-muted backdrop-blur-sm scrollbar-subtle ${
        position ? '' : 'top-1/2 right-3.5 -translate-y-1/2'
      }`}
      style={position ? { left: position.x, top: position.y } : undefined}
    >
      <div className="flex items-center justify-between gap-2 border-b border-divider pb-1">
        <div
          onPointerDown={onDragStart}
          className="flex flex-1 cursor-grab touch-none items-center justify-between tracking-[0.08em] text-[10px] text-section select-none active:cursor-grabbing"
          title="Drag to move"
        >
          CROWD
          <GripHorizontal size={13} />
        </div>
        <button
          type="button"
          className="rounded px-1 text-[10px] text-muted hover:text-fg"
          onClick={() => update(DEFAULT_CROWD_SETTINGS)}
        >
          defaults
        </button>
      </div>

      <Segmented<CrowdPreset>
        label="Preset"
        value={matchingCrowdPreset(settings)}
        options={[
          { value: 'standard', label: 'Standard' },
          { value: 'calibrated', label: 'Calibrated' },
        ]}
        onChange={preset => update(CROWD_PRESETS[preset])}
      />
      <Segmented<SideSetting>
        label="Side rule"
        value={settings.side}
        options={[
          { value: 'left', label: 'Left' },
          { value: 'right', label: 'Right' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={side => update({ side })}
      />
      <Segmented<GuidanceMode>
        label="Steering"
        value={settings.guidance}
        options={[
          { value: 'flow', label: 'Flow field' },
          { value: 'path', label: 'Single path' },
        ]}
        onChange={guidance => update({ guidance })}
      />
      <Slider
        label="Route look-ahead"
        value={settings.routeLookahead}
        range={CROWD_SETTING_RANGES.routeLookahead}
        format={v => `${v} cells`}
        disabled={settings.guidance !== 'flow'}
        onChange={routeLookahead => update({ routeLookahead })}
      />

      <Slider
        label="Avoidance"
        value={settings.avoidance}
        range={CROWD_SETTING_RANGES.avoidance}
        format={v => formatValue(v, '')}
        onChange={avoidance => update({ avoidance })}
      />
      <Slider
        label="Look-ahead"
        value={settings.lookahead}
        range={CROWD_SETTING_RANGES.lookahead}
        format={v => formatValue(v, 's')}
        onChange={lookahead => update({ lookahead })}
      />
      <Slider
        label="Personal space"
        value={settings.personalSpace}
        range={CROWD_SETTING_RANGES.personalSpace}
        format={v => formatValue(v, 'cells')}
        onChange={personalSpace => update({ personalSpace })}
      />
      <Slider
        label="Replan interval"
        value={settings.replanInterval}
        range={CROWD_SETTING_RANGES.replanInterval}
        format={v => `${v} ms`}
        onChange={replanInterval => update({ replanInterval })}
      />

      <div className="flex flex-col gap-1 border-t border-border pt-2">
        <label className="flex cursor-pointer items-center justify-between">
          <span>Congestion costs</span>
          <input
            type="checkbox"
            className="accent-current"
            checked={settings.congestion}
            onChange={e => update({ congestion: e.target.checked })}
          />
        </label>
        <Slider
          label="Cost per density"
          value={settings.congestionCost}
          range={CROWD_SETTING_RANGES.congestionCost}
          format={v => `${v}`}
          disabled={!settings.congestion}
          onChange={congestionCost => update({ congestionCost })}
        />
      </div>

      <button
        type="button"
        aria-expanded={advancedOpen}
        aria-controls={advancedId}
        className="rounded-md border border-border px-1 py-1 text-[11px] text-muted hover:text-fg"
        onClick={() => setAdvancedOpen(open => !open)}
      >
        Advanced
      </button>
      {advancedOpen && (
        <div id={advancedId} className="flex flex-col gap-2.5">
          {ADVANCED_SLIDERS.map(({ key, label, unit }) => (
            <Slider
              key={key}
              label={label}
              value={settings[key]}
              range={CROWD_SETTING_RANGES[key]}
              format={v => formatValue(v, unit)}
              disabled={key.startsWith('side') && settings.side === 'off'}
              onChange={value => update({ [key]: value })}
            />
          ))}
        </div>
      )}
    </section>
  );
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}

function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="flex flex-col gap-1">
      <span>{label}</span>
      <div role="radiogroup" aria-label={label} className="flex rounded-md border border-border p-0.5">
        {options.map(option => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className={`flex-1 rounded px-1 py-1 text-[11px] transition-colors duration-150 ${
              option.value === value ? 'bg-bg text-fg' : 'text-muted hover:text-fg'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface SliderProps {
  label: string;
  value: number;
  range: { readonly min: number; readonly max: number; readonly step: number };
  format: (value: number) => string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

function Slider({ label, value, range, format, disabled = false, onChange }: SliderProps) {
  const id = useId();
  return (
    <div className={`flex flex-col gap-0.5 ${disabled ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className="flex justify-between">
        <span>{label}</span>
        <span className="text-fg">{format(value)}</span>
      </label>
      <input
        id={id}
        type="range"
        className="w-full accent-current"
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        disabled={disabled}
        onChange={e => onChange(Number(e.target.value))}
      />
    </div>
  );
}
