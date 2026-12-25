import { MouseLeft, MouseRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Mode } from '../theme.js';
import type { Scene } from '../world/scene.js';
import { CELL_SIZE, type WorldStats } from '../world/world.js';
import { CrowdPanel } from './CrowdPanel.js';
import { PerfPanel } from './PerfPanel.js';
import { ScenePanel } from './ScenePanel.js';
import { FooterBar } from './FooterBar.js';
import { PaintPanel } from './PaintPanel.js';
import { type SceneKind, SceneSwitch } from './SceneSwitch.js';
import { ShareButton } from './ShareButton.js';
import { type CanvasPoint, glidePreview, type HintPreference, placeHint } from './canvasPointer.js';
import { cursorStyle, evaluatePreview, isPaintMode, isSameStats, type Preview, previewHint } from './canvasPreview.js';
import { draw } from './canvasRender.js';
import { eraseAt, placeAt } from './pointerTool.js';
import { ViewPanel } from './ViewPanel.js';

interface PathfinderCanvasProps {
  scene: Scene;
  onScene: (scene: SceneKind) => void;
  crowdBehavior: boolean;
  onCrowdBehavior: (enabled: boolean) => void;
  mode: Mode | null;
  onMode: (mode: Mode) => void;
  mazeActive: boolean;
  onToggleLabyrinth: () => void;
  onScatterWalls: () => void;
  scatterHint: string | null;
  onReset: () => void;
  showFlow: boolean;
  onShowFlow: (show: boolean) => void;
  showTraces: boolean;
  onShowTraces: (show: boolean) => void;
  showAnchors: boolean;
  onShowAnchors: (show: boolean) => void;
  status: string;
  onStats: (stats: WorldStats) => void;
  /** Called once the target has actually been placed. */
  onTargetPlaced: () => void;
  onShare: () => void;
  sceneImports: number;
}

const HINT_REST_MS = 1500;

export function PathfinderCanvas({
  scene,
  onScene,
  crowdBehavior,
  onCrowdBehavior,
  mode,
  onMode,
  mazeActive,
  onToggleLabyrinth,
  onScatterWalls,
  scatterHint,
  onReset,
  showFlow,
  onShowFlow,
  showTraces,
  onShowTraces,
  showAnchors,
  onShowAnchors,
  status,
  onStats,
  onTargetPlaced,
  onShare,
  sceneImports,
}: PathfinderCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const hintTextRef = useRef<HTMLSpanElement>(null);

  // The render loop is started once; live props reach it through refs.
  const modeRef = useRef(mode);
  const showFlowRef = useRef(showFlow);
  const showTracesRef = useRef(showTraces);
  const showAnchorsRef = useRef(showAnchors);
  const onStatsRef = useRef(onStats);
  const onTargetPlacedRef = useRef(onTargetPlaced);
  modeRef.current = mode;
  showFlowRef.current = showFlow;
  showTracesRef.current = showTraces;
  showAnchorsRef.current = showAnchors;
  onStatsRef.current = onStats;
  onTargetPlacedRef.current = onTargetPlaced;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) {
      return;
    }
    const ctx = canvas.getContext('2d')!;
    const hint = hintRef.current!;
    const hintText = hintTextRef.current!;

    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const viewCols = Math.max(1, Math.floor(rect.width / CELL_SIZE));
      const viewRows = Math.max(1, Math.floor(rect.height / CELL_SIZE));
      width = viewCols * CELL_SIZE;
      height = viewRows * CELL_SIZE;
      canvas.width = Math.round(width * devicePixelRatio);
      canvas.height = Math.round(height * devicePixelRatio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      scene.resize(viewCols, viewRows);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    let painting = false;
    let erasing = false;
    // Last pointer position in canvas pixels; null while the pointer is off-canvas.
    let cursor: CanvasPoint | null = null;
    let lastPointerActivity = 0;
    let shownHint: string | null = null;
    let hintPreference: HintPreference = { above: false, left: false };

    const toCanvasPos = (e: PointerEvent): CanvasPoint => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const handlePointer = (e: PointerEvent, isDrag: boolean) => {
      const mode = modeRef.current;
      if (!mode) {
        return;
      }
      const { x, y } = toCanvasPos(e);
      if (erasing) {
        eraseAt(scene, mode, x, y, isDrag);
        return;
      }
      placeAt(scene, mode, x, y, onTargetPlacedRef.current, isDrag);
    };

    const onDown = (e: PointerEvent) => {
      // Bitmask instead of e.button: a second button pressed mid-drag
      // must not silently cancel the first button's drag mode.
      painting = (e.buttons & 1) !== 0;
      erasing = (e.buttons & 2) !== 0;
      lastPointerActivity = performance.now();
      handlePointer(e, false);
    };
    const onMove = (e: PointerEvent) => {
      cursor = toCanvasPos(e);
      lastPointerActivity = performance.now();
      if ((erasing || painting) && isPaintMode(modeRef.current)) {
        handlePointer(e, true);
      }
    };
    const onUp = (e: PointerEvent) => {
      // Keep a drag alive while its button is still held.
      painting = (e.buttons & 1) !== 0;
      erasing = (e.buttons & 2) !== 0;
    };
    const onLeave = () => {
      cursor = null;
    };
    const onContextMenu = (e: Event) => e.preventDefault();

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('pointerup', onUp);
    // Touch: the OS can take over the gesture (edge swipe, notification)
    // and fire pointercancel instead of pointerup — end the drag then too.
    window.addEventListener('pointercancel', onUp);

    let raf = 0;
    let lastFrame = performance.now();
    let lastStats: WorldStats | null = null;
    let glide: CanvasPoint | null = null;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const perf = scene.world.getPerf();

    const updatePreviewOffset = (dt: number): CanvasPoint => {
      if (!cursor) {
        glide = null;
        return { x: 0, y: 0 };
      }
      const cell = {
        x: Math.floor(cursor.x / CELL_SIZE) * CELL_SIZE,
        y: Math.floor(cursor.y / CELL_SIZE) * CELL_SIZE,
      };
      glide = glidePreview(glide, cell, dt, reducedMotion.matches);
      return { x: glide.x - cell.x, y: glide.y - cell.y };
    };

    const hintFor = (preview: Preview | null, now: number): string | null => {
      const resting = !painting && !erasing && now - lastPointerActivity > HINT_REST_MS;
      return resting && preview ? previewHint(preview, scene.kind === 'crowds') : null;
    };

    const showHint = (nextHint: string | null, preview: Preview | null) => {
      if (!shownHint) {
        hintPreference = { above: Math.random() < 0.5, left: Math.random() < 0.5 };
      }
      shownHint = nextHint;
      hintText.textContent = nextHint;
      hint.style.opacity = nextHint ? '1' : '0';
      if (nextHint) {
        hint.dataset.click = preview?.eraseCandidate ? 'right' : 'left';
      } else {
        delete hint.dataset.click;
      }
    };

    const updateHint = (preview: Preview | null, now: number) => {
      const nextHint = hintFor(preview, now);
      if (nextHint !== shownHint) {
        showHint(nextHint, preview);
      }
      if (nextHint && cursor) {
        const hintSize = { width: hint.offsetWidth, height: hint.offsetHeight };
        const { vertical, horizontal, transform } = placeHint(cursor, hintSize, { width, height }, hintPreference);
        hint.dataset.vertical = vertical;
        hint.dataset.horizontal = horizontal;
        hint.style.transform = transform;
      }
    };

    const reportStats = () => {
      const stats = scene.world.getStats();
      if (!lastStats || !isSameStats(stats, lastStats)) {
        lastStats = stats;
        onStatsRef.current(stats);
      }
    };

    const frame = (now: number) => {
      const dt = now - lastFrame;
      lastFrame = now;
      perf.frame(dt, now);

      perf.begin('Sim');
      scene.step(dt, now);
      perf.end('Sim');

      const preview = cursor && modeRef.current ? evaluatePreview(scene, modeRef.current, cursor.x, cursor.y) : null;
      const previewOffset = updatePreviewOffset(dt);

      perf.begin('Draw');
      draw(
        ctx,
        scene,
        width,
        height,
        showFlowRef.current,
        showTracesRef.current,
        showAnchorsRef.current,
        preview,
        previewOffset,
      );
      perf.end('Draw');

      canvas.style.cursor = cursorStyle(preview);
      updateHint(preview, now);
      reportStats();

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [scene]);

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1">
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="relative">
          <canvas ref={canvasRef} className="block cursor-none touch-none" />
          <div
            ref={hintRef}
            aria-hidden="true"
            className="group pointer-events-none absolute top-0 left-0 z-10 flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-strong bg-panel px-2.5 py-1 font-mono text-[11px] text-fg opacity-0 shadow-lg shadow-bg/60 transition-opacity duration-150"
          >
            <MouseClickIcon />
            <span ref={hintTextRef} />
            <span className="absolute -top-[5px] left-2.5 size-2.5 rotate-45 border-t border-l border-border-strong bg-panel group-data-[horizontal=left]:right-2.5 group-data-[horizontal=left]:left-auto group-data-[vertical=above]:top-auto group-data-[vertical=above]:-bottom-[5px] group-data-[vertical=above]:border-t-0 group-data-[vertical=above]:border-l-0 group-data-[vertical=above]:border-r group-data-[vertical=above]:border-b" />
          </div>
        </div>
      </div>
      <SceneSwitch
        scene={scene.kind}
        onScene={onScene}
        crowdBehavior={crowdBehavior}
        onCrowdBehavior={onCrowdBehavior}
      />
      <PaintPanel
        scene={scene.kind}
        onReset={onReset}
        mode={mode}
        onMode={onMode}
        mazeActive={mazeActive}
        onToggleLabyrinth={onToggleLabyrinth}
        onScatterWalls={onScatterWalls}
        scatterHint={scatterHint}
      />
      <ViewPanel
        showFlow={showFlow}
        onShowFlow={onShowFlow}
        showTraces={showTraces}
        onShowTraces={onShowTraces}
        showAnchors={showAnchors}
        onShowAnchors={onShowAnchors}
        status={status}
      />
      {scene.kind === 'crowds' && <ScenePanel scene={scene} />}
      {scene.kind === 'crowds' && <CrowdPanel key={sceneImports} world={scene.world} />}
      <div className="absolute right-3.5 bottom-3.5 flex items-end gap-2">
        <PerfPanel world={scene.world} />
      </div>
      <FooterBar>
        <ShareButton key={scene.kind} scene={scene} onShare={onShare} />
      </FooterBar>
    </div>
  );
}

const MOUSE_BUTTON_PULSE = 'animate-mouse-click fill-secondary stroke-none motion-reduce:animate-none';

function MouseClickIcon() {
  return (
    <>
      <MouseLeft className="hidden size-6 shrink-0 text-muted group-data-[click=left]:block" strokeWidth={1.75}>
        <circle cx="7" cy="4" r="2" className={MOUSE_BUTTON_PULSE} />
      </MouseLeft>
      <MouseRight className="hidden size-6 shrink-0 text-muted group-data-[click=right]:block" strokeWidth={1.75}>
        <circle cx="17" cy="4" r="2" className={MOUSE_BUTTON_PULSE} />
      </MouseRight>
    </>
  );
}
