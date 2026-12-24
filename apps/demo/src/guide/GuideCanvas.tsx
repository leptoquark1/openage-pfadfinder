import { COST_IMPASSABLE, COST_MIN } from '@leptoquark1/openage-pfadfinder';
import { useEffect, useRef } from 'react';
import type { Insets } from './layout.js';
import type { GuideModel } from './model/types.js';
import type { Player } from './player.js';
import {
  type CameraPose,
  glideTowards,
  holdsMargins,
  isTransitionOver,
  outgoingOpacity,
  type SlideTransition,
} from './canvas/motion.js';
import { smooth } from './canvas/primitives.js';
import { type DrawInput, drawGuide } from './canvas/render.js';
import { screenToCell } from './layout.js';
import { type Cell, COST_MUD, type Scenario, withCost, withPin } from './scenarios.js';
import { mixScene, type Scene } from './story/scene.js';
import type { GuideStep, Timeline, Tool } from './story/types.js';
import type { MapReveal } from './tour.js';

const TOOL_COST: Partial<Record<Tool, number>> = {
  wall: COST_IMPASSABLE,
  mud: COST_MUD,
  erase: COST_MIN,
};

/** The hovered cell and the pointer position on the canvas. */
export interface HoverPoint {
  readonly cell: Cell;
  readonly x: number;
  readonly y: number;
}

interface GuideCanvasProps {
  player: Player;
  timeline: Timeline;
  tool: Tool;
  /** Tools the current step offers; pins can only be dragged when theirs is included. */
  tools: readonly Tool[];
  /** Whether the current step reacts to the pointer at all. */
  interactive: boolean;
  insets: Insets;
  /** The drawing shown instead of the current scene. */
  reveal: MapReveal | null;
  /** Shows only the terrain, the path, its two ends and the units. */
  plainMap: boolean;
  /** The intro slide on show; moving to another slide or out of the intro dissolves the scene. */
  slide: number | null;
  onEdit: (edit: (scenario: Scenario) => Scenario) => void;
  onHover: (hover: HoverPoint | null) => void;
}

const sameCell = (a: Cell | null, b: Cell | null) => a?.ne === b?.ne && a?.se === b?.se;

export function GuideCanvas({
  player,
  timeline,
  tool,
  tools,
  interactive,
  insets,
  reveal,
  plainMap,
  slide,
  onEdit,
  onHover,
}: GuideCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // The render loop is started once; live props reach it through refs.
  const live = useRef({ timeline, tool, tools, interactive, insets, reveal, plainMap, slide, onEdit, onHover });
  live.current = { timeline, tool, tools, interactive, insets, reveal, plainMap, slide, onEdit, onHover };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) {
      return;
    }
    const ctx = canvas.getContext('2d')!;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let ratio = 1;
    const resize = () => {
      const rect = container.getBoundingClientRect();
      ratio = devicePixelRatio;
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    let pose: CameraPose | null = null;
    let hover: Cell | null = null;
    let drag: 'start' | 'target' | 'paint' | null = null;
    let lastPaint: Cell | null = null;
    let pointer: { x: number; y: number } | null = null;

    const cellUnderPointer = (): Cell | null => {
      if (!pointer || !pose || !live.current.interactive) {
        return null;
      }
      return screenToCell(width, height, pose.camera, pose.margins, pointer.x, pointer.y);
    };

    const trackPointer = (e: PointerEvent): Cell | null => {
      const rect = canvas.getBoundingClientRect();
      pointer = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      return cellUnderPointer();
    };

    const reportHover = () => live.current.onHover(hover && pointer && { cell: hover, ...pointer });

    const pinAt = (cell: Cell): 'start' | 'target' | null => {
      const { timeline: current, tools: offered } = live.current;
      const { start, target } = current.model.scenario;
      if (offered.includes('start') && sameCell(cell, start)) {
        return 'start';
      }
      return offered.includes('target') && sameCell(cell, target) ? 'target' : null;
    };

    const paintTo = (cell: Cell) => {
      const cost = TOOL_COST[live.current.tool];
      if (cost === undefined) {
        return;
      }
      // A fast stroke skips cells between two events; fill them in.
      const from = lastPaint ?? cell;
      const steps = Math.max(Math.abs(cell.ne - from.ne), Math.abs(cell.se - from.se), 1);
      const cells = Array.from({ length: steps + 1 }, (_, i) => ({
        ne: Math.round(from.ne + ((cell.ne - from.ne) * i) / steps),
        se: Math.round(from.se + ((cell.se - from.se) * i) / steps),
      }));
      live.current.onEdit(scenario => cells.reduce((next, c) => withCost(next, c, cost), scenario));
      lastPaint = cell;
    };

    const onDown = (e: PointerEvent) => {
      const cell = trackPointer(e);
      if (!cell || e.button !== 0) {
        return;
      }
      const active = live.current.tool;
      if (active === 'start' || active === 'target') {
        drag = active;
        live.current.onEdit(scenario => withPin(scenario, active, cell));
      } else if (active === 'inspect') {
        drag = pinAt(cell);
      } else {
        drag = 'paint';
        lastPaint = null;
        paintTo(cell);
      }
      if (drag) {
        live.current.onHover(null);
        canvas.setPointerCapture(e.pointerId);
      }
    };

    const applyMove = (cell: Cell | null) => {
      if (cell && (drag === 'start' || drag === 'target')) {
        const pin = drag;
        live.current.onEdit(scenario => withPin(scenario, pin, cell));
      } else if (cell && drag === 'paint') {
        paintTo(cell);
      } else if (!drag) {
        reportHover();
      }
    };

    const onMove = (e: PointerEvent) => {
      const cell = trackPointer(e);
      if (!cell) {
        lastPaint = null;
      }
      if (sameCell(cell, hover)) {
        return;
      }
      hover = cell;
      applyMove(cell);
    };

    const onUp = () => {
      drag = null;
      lastPaint = null;
    };

    const onLeave = () => {
      if (!drag) {
        pointer = null;
        hover = null;
        live.current.onHover(null);
      }
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);

    let raf = 0;
    let last = performance.now();
    let finaleStart: number | null = null;
    let shownReveal: MapReveal | null = null;
    let revealStart = 0;
    let shownSlide = live.current.slide;
    let transition: SlideTransition | null = null;
    let shownModel: GuideModel | null = null;
    const outgoing = document.createElement('canvas');

    const fitOutgoingToCanvas = () => {
      outgoing.width = canvas.width;
      outgoing.height = canvas.height;
    };

    const beginTransition = (now: number, nextSlide: number | null) => {
      const handsOver = nextSlide === null && shownReveal === 'map' && shownModel;
      transition = { start: now, handover: handsOver ? { model: handsOver, revealStart } : null };
      // The canvas still holds the last frame of the old slide: keep it to dissolve it.
      if (!handsOver) {
        fitOutgoingToCanvas();
        outgoing.getContext('2d')!.drawImage(canvas, 0, 0);
      }
    };

    const updateTransition = (now: number) => {
      const { slide: nextSlide } = live.current;
      if (nextSlide !== shownSlide) {
        if (shownSlide !== null && !reducedMotion && canvas.width > 0 && canvas.height > 0) {
          beginTransition(now, nextSlide);
        }
        shownSlide = nextSlide;
        // Slides can share a step, so the crowd starts over on each of them.
        finaleStart = null;
      }
      if (transition && isTransitionOver(transition, now)) {
        transition = null;
      }
    };

    // The camera moves under a resting pointer, so the hovered cell can change without a pointer event.
    const refreshHover = () => {
      if (!pointer || drag) {
        return;
      }
      const under = cellUnderPointer();
      if (!sameCell(under, hover)) {
        hover = under;
        reportHover();
      }
    };

    const updateFinale = (now: number, step: GuideStep, isLastStep: boolean) => {
      // Once the story is over, the crowd keeps streaming to the target.
      const finale = !reducedMotion && isLastStep && player.t >= 1 && step.chapter === 'crowd';
      finaleStart = finale ? (finaleStart ?? now) : null;
    };

    const updateReveal = (now: number) => {
      // Each drawing restarts whenever the reader comes back to it.
      if (live.current.reveal !== shownReveal) {
        shownReveal = live.current.reveal;
        revealStart = now;
      }
    };

    const drawHandoverMap = (handover: NonNullable<SlideTransition['handover']>, input: DrawInput) => {
      if (outgoing.width !== canvas.width || outgoing.height !== canvas.height) {
        fitOutgoingToCanvas();
      }
      const layer = outgoing.getContext('2d')!;
      layer.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawGuide(layer, handover.model, {
        ...input,
        hover: null,
        ghostPins: false,
        crowdClock: null,
        reveal: { kind: 'map', seconds: (input.now - handover.revealStart) / 1000 },
        plainMap: false,
        costLabels: false,
      });
    };

    const drawTransition = (running: SlideTransition, input: DrawInput) => {
      if (running.handover) {
        drawHandoverMap(running.handover, input);
      }
      ctx.save();
      ctx.globalAlpha = outgoingOpacity(running, input.now);
      ctx.drawImage(outgoing, 0, 0, width, height);
      ctx.restore();
    };

    const draw = (now: number, { camera, margins }: CameraPose, scene: Scene) => {
      if (width <= 0 || height <= 0) {
        return;
      }
      const { timeline: current, tool: activeTool, interactive: reacts, plainMap: plain, slide: at } = live.current;
      const seconds = reducedMotion ? Number.POSITIVE_INFINITY : (now - revealStart) / 1000;
      const input: DrawInput = {
        width,
        height,
        camera,
        insets: margins,
        scene,
        now,
        hover: reacts ? hover : null,
        ghostPins: activeTool !== 'inspect',
        crowdClock: finaleStart === null ? null : (now - finaleStart) / 1000,
        reveal: shownReveal && { kind: shownReveal, seconds },
        plainMap: plain,
        costLabels: at === null,
      };
      drawGuide(ctx, current.model, input);
      shownModel = current.model;
      if (transition) {
        drawTransition(transition, input);
      }
    };

    const cursorStyle = (): string => {
      if (drag) {
        return 'grabbing';
      }
      const { tool: activeTool, interactive: reacts } = live.current;
      if (!reacts) {
        return 'default';
      }
      if (activeTool !== 'inspect') {
        return 'crosshair';
      }
      return hover && pinAt(hover) ? 'grab' : 'default';
    };

    const frame = (now: number) => {
      // Moving to a display with another scale keeps the CSS size, so ResizeObserver stays silent.
      if (devicePixelRatio !== ratio) {
        resize();
      }
      const dt = Math.min(now - last, 100);
      last = now;
      player.tick(reducedMotion ? Number.POSITIVE_INFINITY : dt);
      updateTransition(now);

      const { steps } = live.current.timeline;
      const index = Math.min(player.index, steps.length - 1);
      const step = steps[index]!;
      const previous = steps[index - 1]?.scene ?? step.scene;
      const scene = mixScene(previous, step.scene, smooth(player.t));

      const goal: CameraPose = { camera: scene.camera, margins: live.current.insets };
      pose = pose && !reducedMotion ? glideTowards(pose, goal, dt, holdsMargins(transition, now)) : goal;

      refreshHover();
      updateFinale(now, step, index === steps.length - 1);
      updateReveal(now);
      draw(now, pose, scene);
      canvas.style.cursor = cursorStyle();

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
    };
  }, [player]);

  return (
    <div ref={containerRef} className="absolute inset-0">
      <canvas
        ref={canvasRef}
        className="block touch-none"
        role="img"
        aria-label="Animated view of the grid and the current pathfinding step"
      />
    </div>
  );
}
