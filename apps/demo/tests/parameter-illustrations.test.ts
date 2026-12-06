import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PARAMETER_ILLUSTRATIONS } from '../src/components/illustrations/index.js';
import {
  CROWD_PARAMETERS,
  CROWD_PRESETS,
  type CrowdSettings,
  type OptionGroup,
  patchCrowdSettings,
} from '../src/world/crowd.js';

const numberParameters = (Object.keys(CROWD_PARAMETERS) as OptionGroup[]).flatMap(group =>
  CROWD_PARAMETERS[group].parameters
    .filter(parameter => parameter.kind === 'number')
    .map(parameter => ({ group, parameter })),
);

const render = (settings: CrowdSettings, group: OptionGroup, key: string) =>
  renderToStaticMarkup(PARAMETER_ILLUSTRATIONS[group][key]!(settings) as ReactElement);

const allParameters = (Object.keys(CROWD_PARAMETERS) as OptionGroup[]).flatMap(group =>
  CROWD_PARAMETERS[group].parameters.map(parameter => ({ group, parameter })),
);

describe('parameter descriptions', () => {
  it.each(allParameters)('describes $group.$parameter.key in one or two sentences', ({ parameter }) => {
    expect(parameter.description.split(/(?<=\.)\s/).length).toBeLessThanOrEqual(2);
    expect(parameter.description).toMatch(/\.$/);
  });
});

describe('parameter illustrations', () => {
  it.each(numberParameters)('illustrates $group.$parameter.key', ({ group, parameter }) => {
    expect(PARAMETER_ILLUSTRATIONS[group][parameter.key]).toBeDefined();
  });

  it.each(numberParameters)('draws $group.$parameter.key at every bound and preset', ({ group, parameter }) => {
    for (const preset of Object.values(CROWD_PRESETS)) {
      for (const value of [parameter.min, parameter.max]) {
        const settings = patchCrowdSettings(preset, { options: { [group]: { [parameter.key]: value } } });
        const markup = render(settings, group, parameter.key);
        expect(markup).toContain('<svg');
        expect(markup).not.toMatch(/NaN|Infinity/);
      }
    }
  });
});
