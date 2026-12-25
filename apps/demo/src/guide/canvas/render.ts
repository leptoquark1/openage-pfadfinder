import { COLORS } from '../../theme.js';
import { type Insets, makeView, type View } from '../layout.js';
import type { GuideModel } from '../model/types.js';
import type { Cell } from '../scenarios.js';
import type { Box, Scene } from '../story/scene.js';
import type { MapReveal } from '../tour.js';
import { drawFields } from './layers/fields.js';
import { drawCoords, drawHover, drawPins, drawSpotlight } from './layers/markers.js';
import { drawCrowd, drawRoute } from './layers/route.js';
import { drawGraph } from './layers/search.js';
import { drawAreas, drawFrames, drawPortals } from './layers/structure.js';
import { drawBackdrop, drawCells, drawStrip, drawTerrain } from './layers/terrain.js';
import { drawFlowReveal, drawGatesReveal, drawGridReveal, drawProblem, drawSearchReveal } from './reveals.js';

interface RunningReveal {
  readonly kind: MapReveal;
  readonly seconds: number;
}

export interface DrawInput {
  readonly width: number;
  readonly height: number;
  readonly camera: Box;
  /** Canvas space the map leaves free for the floating interface. */
  readonly insets: Insets;
  readonly scene: Scene;
  readonly now: number;
  readonly hover: Cell | null;
  /** Show the pins before the story reaches them, while editing the map. */
  readonly ghostPins: boolean;
  /** Seconds the crowd has been looping after the story ended; null during the story. */
  readonly crowdClock: number | null;
  /** The drawing that replaces the scene, and how many seconds it has been running. */
  readonly reveal: RunningReveal | null;
  /** Leaves out cells, sectors and all search layers. */
  readonly plainMap: boolean;
  /** Writes each cell's movement cost into it, when there is room. */
  readonly costLabels: boolean;
}

export function drawGuide(ctx: CanvasRenderingContext2D, model: GuideModel, input: DrawInput): void {
  const v = makeView(input.width, input.height, input.camera, input.insets);
  ctx.save();
  if (input.reveal !== null) {
    drawRevealSlide(ctx, model, input, input.reveal, v);
  } else if (input.plainMap) {
    drawPlainMap(ctx, model, input, v);
  } else {
    drawStory(ctx, model, input, v);
  }
  ctx.restore();
}

function drawRevealSlide(
  ctx: CanvasRenderingContext2D,
  model: GuideModel,
  input: DrawInput,
  reveal: RunningReveal,
  v: View,
): void {
  fillBackground(ctx, input);
  if (reveal.kind === 'problem') {
    drawTerrain(ctx, model, v);
    drawProblem(ctx, model, v, reveal.seconds);
  } else {
    drawGridReveal(ctx, model, v, reveal.kind === 'grid' ? reveal.seconds : Number.POSITIVE_INFINITY);
    drawRevealOnGrid(ctx, model, input, reveal, v);
  }
  drawPins(ctx, model, { ...input.scene, pins: 1 }, v, input.now, false);
}

function drawRevealOnGrid(
  ctx: CanvasRenderingContext2D,
  model: GuideModel,
  { scene, now, crowdClock }: DrawInput,
  { kind, seconds }: RunningReveal,
  v: View,
): void {
  switch (kind) {
    case 'gates':
      drawGatesReveal(ctx, model, v, seconds);
      break;
    case 'search':
      drawSearchReveal(ctx, model, v, seconds);
      break;
    case 'flow':
      drawFlowReveal(ctx, model, v, seconds);
      break;
    case 'map': {
      // This slide rests on an early step, so the path and the crowd run on the drawing's own clock.
      const finished = { ...scene, route: 0, walk: 1, crowd: 1 };
      drawRoute(ctx, model, finished, v, now);
      drawCrowd(ctx, model, finished, v, Number.isFinite(seconds) ? seconds : null);
      break;
    }
    case 'crowd':
      drawFlowReveal(ctx, model, v, Number.POSITIVE_INFINITY, 0.55);
      drawCrowd(ctx, model, scene, v, crowdClock);
      break;
  }
}

function drawPlainMap(ctx: CanvasRenderingContext2D, model: GuideModel, input: DrawInput, v: View): void {
  const { scene, now, crowdClock } = input;
  fillBackground(ctx, input);
  drawTerrain(ctx, model, v);
  drawRoute(ctx, model, { ...scene, route: 0 }, v, now);
  drawCrowd(ctx, model, scene, v, crowdClock);
  drawPins(ctx, model, scene, v, now, false);
}

function drawStory(ctx: CanvasRenderingContext2D, model: GuideModel, input: DrawInput, v: View): void {
  const { width, height, camera, scene, now, hover, ghostPins, crowdClock, costLabels } = input;
  drawBackdrop(ctx, width, height, v);
  drawStrip(ctx, model, scene, v);
  drawCells(ctx, model, scene, v, costLabels);
  drawFields(ctx, model, scene, v, now);
  drawAreas(ctx, model, scene, v);
  drawFrames(ctx, model, scene, v, now);
  drawPortals(ctx, model, scene, v, now);
  drawGraph(ctx, model, scene, v, now, hover);
  drawSpotlight(ctx, scene, width, height, camera, v);
  drawRoute(ctx, model, scene, v, now);
  drawCrowd(ctx, model, scene, v, crowdClock);
  drawCoords(ctx, model, scene, v);
  drawPins(ctx, model, scene, v, now, ghostPins);
  drawHover(ctx, hover, v);
}

function fillBackground(ctx: CanvasRenderingContext2D, { width, height }: DrawInput): void {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, width, height);
}
