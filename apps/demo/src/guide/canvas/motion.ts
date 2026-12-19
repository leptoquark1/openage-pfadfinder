import type { Insets } from '../layout.js';
import type { GuideModel } from '../model/types.js';
import type { Box } from '../story/scene.js';
import { SCENE_FADE_MS, SCENE_HANDOVER_HOLD_MS, SCENE_HANDOVER_MS, sceneFade } from '../tour.js';
import { lerp, smooth } from './primitives.js';

const GLIDE_MS = 170;

export interface CameraPose {
  readonly camera: Box;
  readonly margins: Insets;
}

export interface SlideTransition {
  readonly start: number;
  /** Leaving the last slide, its map keeps being drawn so it glides along with the full map below it. */
  readonly handover: { readonly model: GuideModel; readonly revealStart: number } | null;
}

export function glideTowards(from: CameraPose, goal: CameraPose, dtMs: number, holdMargins: boolean): CameraPose {
  const k = 1 - Math.exp(-dtMs / GLIDE_MS);
  return {
    camera: {
      x: lerp(from.camera.x, goal.camera.x, k),
      y: lerp(from.camera.y, goal.camera.y, k),
      w: lerp(from.camera.w, goal.camera.w, k),
      h: lerp(from.camera.h, goal.camera.h, k),
    },
    margins: holdMargins
      ? from.margins
      : {
          top: lerp(from.margins.top, goal.margins.top, k),
          right: lerp(from.margins.right, goal.margins.right, k),
          bottom: lerp(from.margins.bottom, goal.margins.bottom, k),
          left: lerp(from.margins.left, goal.margins.left, k),
        },
  };
}

const transitionDuration = ({ handover }: SlideTransition) => (handover ? SCENE_HANDOVER_MS : SCENE_FADE_MS);

export const isTransitionOver = (transition: SlideTransition, now: number): boolean =>
  now - transition.start >= transitionDuration(transition);

export const holdsMargins = (transition: SlideTransition | null, now: number): boolean =>
  transition !== null && transition.handover !== null && now - transition.start < SCENE_HANDOVER_HOLD_MS;

export const outgoingOpacity = (transition: SlideTransition, now: number): number =>
  smooth(sceneFade(now - transition.start, transitionDuration(transition)));
