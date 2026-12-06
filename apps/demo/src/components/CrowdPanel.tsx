import { GripHorizontal, Share2 } from 'lucide-react';
import { type ReactNode, useCallback, useId, useState } from 'react';
import {
  activeOptionGroups,
  type ArrivalKind,
  CROWD_PARAMETERS,
  type CrowdPreset,
  type CrowdSettings,
  type CrowdSettingsPatch,
  defaultCrowdPreset,
  type GuidanceMode,
  type MathMode,
  matchingCrowdPreset,
  type NumberParameter,
  type OptionGroup,
  PLANNING_INTERVAL_DESCRIPTION,
  PLANNING_INTERVAL_RANGE,
  type SideSetting,
  type SolverKind,
  type TargetsKind,
  withCrowdPreset,
} from '../world/crowd.js';
import type { World } from '../world/world.js';
import { PARAMETER_ILLUSTRATIONS } from './illustrations/index.js';
import { useParameterTooltip } from './ParameterTooltip.js';
import { useDraggable } from './useDraggable.js';

interface CrowdPanelProps {
  world: World;
  onShare: () => void;
}

const SECTION_GROUPS: readonly OptionGroup[] = ['simulation', 'overlap', 'densityCost'];
const ADVANCED_STRATEGY_GROUPS: readonly OptionGroup[] = ['flowRoute', 'path', 'orca', 'slots', 'stepAside'];

const formatValue = (value: number, unit: string) => `${Number(value.toFixed(4))} ${unit}`.trim();

export function CrowdPanel({ world, onShare }: CrowdPanelProps) {
  const [settings, setSettings] = useState<CrowdSettings>(() => world.getCrowdSettings());
  const { panelRef, position, onDragStart } = useDraggable();

  const update = useCallback(
    (patch: CrowdSettingsPatch) => {
      world.setCrowdSettings(patch);
      setSettings(world.getCrowdSettings());
    },
    [world],
  );
  const applyPreset = (preset: CrowdPreset) => update(withCrowdPreset(settings, preset));
  const groups = activeOptionGroups(settings).filter(group => !SECTION_GROUPS.includes(group));
  const advancedGroups = groups.filter(group => ADVANCED_STRATEGY_GROUPS.includes(group));
  const basicGroups = groups.filter(group => !ADVANCED_STRATEGY_GROUPS.includes(group) && group !== 'sideRule');
  const preset = matchingCrowdPreset(settings);

  return (
    <section
      ref={panelRef}
      aria-label="Crowd settings"
      className={`absolute flex max-h-[min(70vh,calc(100%-1.75rem))] w-64 flex-col gap-2.5 overflow-y-auto rounded-lg border border-border bg-panel/85 px-3 py-2 font-mono text-[11px] text-muted backdrop-blur-sm scrollbar-subtle ${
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
          aria-label="Share scene"
          title="Share scene"
          className="rounded px-1 text-muted hover:text-fg"
          onClick={onShare}
        >
          <Share2 size={12} />
        </button>
        <button
          type="button"
          className="rounded px-1 text-[10px] text-muted hover:text-fg"
          onClick={() => applyPreset(defaultCrowdPreset(settings))}
        >
          defaults
        </button>
      </div>

      <label className="flex flex-col gap-1">
        <span>Strategy</span>
        <select
          className="rounded-md border border-border bg-panel px-1 py-1 text-[11px] text-fg"
          value={preset ?? ''}
          onChange={e => applyPreset(e.target.value as CrowdPreset)}
        >
          {preset === null && (
            <option value="" disabled>
              Custom
            </option>
          )}
          <option value="socialForce">Social force</option>
          <option value="calibrated">Social force (calibrated)</option>
          <option value="orca">ORCA (RTS)</option>
        </select>
      </label>
      <Collapsible title="Axes">
        <Segmented<GuidanceMode>
          label="Steering"
          value={settings.guidance}
          options={[
            { value: 'flow', label: 'Flow field' },
            { value: 'path', label: 'Single path' },
          ]}
          onChange={guidance => update({ guidance })}
        />
        <Segmented<SolverKind>
          label="Velocity"
          value={settings.solver}
          options={[
            { value: 'socialForce', label: 'Social force' },
            { value: 'orca', label: 'ORCA' },
          ]}
          onChange={solver => update({ solver })}
        />
        <Segmented<TargetsKind>
          label="Targets"
          value={settings.targets}
          options={[
            { value: 'cellCenter', label: 'Cell center' },
            { value: 'slots', label: 'Slots' },
          ]}
          onChange={targets => update({ targets })}
        />
        <Segmented<ArrivalKind>
          label="After arrival"
          value={settings.arrival}
          options={[
            { value: 'hold', label: 'Hold' },
            { value: 'stepAsideReturnHome', label: 'Step aside' },
          ]}
          onChange={arrival => update({ arrival })}
        />
        {advancedGroups.map(group => (
          <ParameterGroupControls key={group} group={group} settings={settings} update={update} />
        ))}
      </Collapsible>

      {basicGroups.map(group => (
        <ParameterGroupControls key={group} group={group} settings={settings} update={update} />
      ))}
      <ParameterGroupControls
        group="sideRule"
        settings={settings}
        update={update}
        hideOptions={settings.sideRule === 'off'}
      >
        <Segmented<SideSetting>
          label="Side"
          value={settings.sideRule}
          options={[
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
            { value: 'off', label: 'Off' },
          ]}
          onChange={sideRule => update({ sideRule })}
        />
      </ParameterGroupControls>

      <Collapsible title="SIMULATION">
        <Segmented<MathMode>
          label="Math"
          value={settings.math}
          options={[
            { value: 'native', label: 'Native' },
            { value: 'strict', label: 'Strict (lockstep)' },
          ]}
          onChange={math => update({ math })}
        />
        <Slider
          label="Planning interval"
          description={PLANNING_INTERVAL_DESCRIPTION}
          value={settings.planningInterval}
          range={PLANNING_INTERVAL_RANGE}
          format={v => `${v} ms`}
          onChange={planningInterval => update({ planningInterval })}
        />
        <ParameterGroupControls group="simulation" settings={settings} update={update} />
        <ParameterGroupControls group="overlap" settings={settings} update={update} />
      </Collapsible>

      <div className="flex flex-col gap-2.5 border-t border-border pt-2">
        <label className="flex cursor-pointer items-center justify-between">
          <span>Congestion costs</span>
          <input
            type="checkbox"
            className="accent-current"
            checked={settings.congestion}
            onChange={e => update({ congestion: e.target.checked })}
          />
        </label>
        {settings.congestion && <ParameterGroupControls group="densityCost" settings={settings} update={update} />}
      </div>
    </section>
  );
}

interface ParameterGroupControlsProps {
  group: OptionGroup;
  settings: CrowdSettings;
  update: (patch: CrowdSettingsPatch) => void;
  children?: ReactNode;
  hideOptions?: boolean;
}

function Collapsible({
  title,
  initiallyOpen = false,
  children,
}: {
  title: string;
  initiallyOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const contentId = useId();
  return (
    <fieldset aria-label={title} className="flex min-w-0 flex-col border-0 border-t border-border p-0 pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        className="flex justify-between text-left tracking-[0.08em] text-[10px] text-section"
        onClick={() => setOpen(o => !o)}
      >
        {title.toUpperCase()}
        <span>{open ? '−' : '+'}</span>
      </button>
      <div
        id={contentId}
        inert={!open}
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="flex min-h-0 flex-col gap-2.5 overflow-hidden pt-2.5">{children}</div>
      </div>
    </fieldset>
  );
}

function ParameterGroupControls({
  group,
  settings,
  update,
  children,
  hideOptions = false,
}: ParameterGroupControlsProps) {
  const { title, parameters } = CROWD_PARAMETERS[group];
  const values = settings.options[group] as unknown as Record<string, number | boolean>;
  const change = (key: string, value: number | boolean) => update({ options: { [group]: { [key]: value } } });

  return (
    <Collapsible title={title}>
      {children}
      {!hideOptions &&
        parameters.map(parameter =>
          parameter.kind === 'toggle' ? (
            <Toggle
              key={parameter.key}
              label={parameter.label}
              description={parameter.description}
              checked={values[parameter.key] === true}
              onChange={checked => change(parameter.key, checked)}
            />
          ) : (
            <Slider
              key={parameter.key}
              label={parameter.label}
              description={parameter.description}
              value={values[parameter.key] as number}
              range={parameter satisfies NumberParameter}
              format={v => formatValue(v, parameter.unit)}
              onChange={value => change(parameter.key, value)}
              illustration={PARAMETER_ILLUSTRATIONS[group][parameter.key]?.(settings)}
            />
          ),
        )}
    </Collapsible>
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
  description: string;
  value: number;
  range: { readonly min: number; readonly max: number; readonly step: number };
  format: (value: number) => string;
  onChange: (value: number) => void;
  illustration?: ReactNode;
}

function Slider({ label, description, value, range, format, onChange, illustration }: SliderProps) {
  const id = useId();
  const { rowProps, inputProps, tooltip } = useParameterTooltip(description, illustration);
  return (
    <div className="flex flex-col gap-0.5" {...rowProps}>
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
        {...inputProps}
        onChange={e => onChange(Number(e.target.value))}
      />
      {tooltip}
    </div>
  );
}

interface ToggleProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function Toggle({ label, description, checked, onChange }: ToggleProps) {
  const { rowProps, inputProps, tooltip } = useParameterTooltip(description);
  return (
    <div {...rowProps}>
      <label className="flex cursor-pointer items-center justify-between">
        <span>{label}</span>
        <input
          type="checkbox"
          className="accent-current"
          checked={checked}
          {...inputProps}
          onChange={e => onChange(e.target.checked)}
        />
      </label>
      {tooltip}
    </div>
  );
}
