import type { CrowdOptionValues } from '../../world/crowd.js';
import { type Illustrate, PlotFrame, type Point, sample, TimelineFrame } from './primitives.js';

type DensityCostOptions = CrowdOptionValues['densityCost'];

const COMMITS = 40;
const jitter = (commit: number) => ((commit * 7) % 5) - 2;
const targetSurcharge = (commit: number) =>
  Math.max(0, commit < 12 ? 5 * commit : commit < 24 ? 55 + jitter(commit) : 55 - 5 * (commit - 24));

function surchargeCurve(caption: (densityCost: DensityCostOptions) => string): Illustrate {
  return ({ options: { densityCost } }) => (
    <PlotFrame
      caption={caption(densityCost)}
      xMax={3}
      yMax={254}
      xUnit="agents/cell"
      series={[
        {
          points: sample(
            density =>
              Math.min(
                densityCost.maxSurcharge,
                Math.round(densityCost.costPerDensity * Math.max(0, density - densityCost.freeDensity)),
              ),
            3,
          ),
          className: 'stroke-mob',
        },
      ]}
      xMarks={[densityCost.freeDensity]}
      yMarks={[densityCost.maxSurcharge]}
    />
  );
}

function nextWrittenSurcharge(current: number, target: number, densityCost: DensityCostOptions): number {
  if (target - current >= densityCost.riseThreshold) {
    return Math.min(target, current + densityCost.maxStep);
  }
  if (current - target >= densityCost.fallThreshold || (target === 0 && current > 0)) {
    return Math.max(target, current - densityCost.maxStep);
  }
  return current;
}

function hysteresis(caption: (densityCost: DensityCostOptions) => string): Illustrate {
  return ({ options: { densityCost } }) => {
    const targets: Point[] = Array.from({ length: COMMITS }, (_, commit) => [commit, targetSurcharge(commit)]);
    let current = 0;
    const written = targets.flatMap(([commit, target]): Point[] => {
      const previous = current;
      current = nextWrittenSurcharge(previous, target, densityCost);
      return [
        [commit, previous],
        [commit, current],
      ];
    });
    return (
      <PlotFrame
        caption={caption(densityCost)}
        xMax={COMMITS - 1}
        yMax={70}
        xUnit="commits"
        series={[
          { points: targets, className: 'stroke-muted/60' },
          { points: written, className: 'stroke-mob' },
        ]}
      />
    );
  };
}

export const DENSITY_COST_ILLUSTRATIONS: Readonly<Record<string, Illustrate>> = {
  costPerDensity: surchargeCurve(
    ({ costPerDensity }) => `Surcharge rises by ${costPerDensity} per agent/cell above the free density.`,
  ),
  freeDensity: surchargeCurve(({ freeDensity }) => `Up to ${freeDensity} agents/cell cost nothing extra.`),
  maxSurcharge: surchargeCurve(({ maxSurcharge }) => `Caps the surcharge at ${maxSurcharge}.`),
  smoothingTime: ({ options: { densityCost } }) => (
    <PlotFrame
      caption={`Density follows a jump with a time constant of ${densityCost.smoothingTime} s.`}
      xMax={10}
      yMax={1}
      xUnit="s"
      series={[
        {
          points: sample(t => (densityCost.smoothingTime === 0 ? 1 : 1 - Math.exp(-t / densityCost.smoothingTime)), 10),
          className: 'stroke-mob',
        },
      ]}
      xMarks={[densityCost.smoothingTime]}
    />
  ),
  riseThreshold: hysteresis(
    ({ riseThreshold }) => `Written surcharge rises once the target exceeds it by ${riseThreshold}.`,
  ),
  fallThreshold: hysteresis(
    ({ fallThreshold }) => `Written surcharge falls once the target is ${fallThreshold} below it.`,
  ),
  maxStep: hysteresis(({ maxStep }) => `Changes the written surcharge by at most ${maxStep} per write.`),
  commitInterval: ({ options: { densityCost } }) => (
    <TimelineFrame
      caption={`Writes surcharges into the cost fields every ${densityCost.commitInterval} s.`}
      max={5}
      unit="s"
      value={densityCost.commitInterval}
      periodic
    />
  ),
  dwellTime: ({ options: { densityCost } }) => (
    <TimelineFrame
      caption={`A sector keeps its costs for at least ${densityCost.dwellTime} s after a write.`}
      max={10}
      unit="s"
      value={densityCost.dwellTime}
    />
  ),
};
