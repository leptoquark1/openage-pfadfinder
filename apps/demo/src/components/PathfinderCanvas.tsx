import type { Grid, Waypoint } from '@leptoquark1/openage-pfadfinder';
import {
  COST_IMPASSABLE,
  COST_MIN,
  FLOW_DIR_MASK,
  FLOW_LOS_MASK,
  FLOW_PATHABLE_MASK,
} from '@leptoquark1/openage-pfadfinder';
import { MouseLeft, MouseRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
  COLORS,
  MODES,
  type Mode,
  PREVIEW_BAD,
  PREVIEW_BAD_FILL,
  PREVIEW_OK,
  PREVIEW_OK_FILL,
  TERRAIN_ALPHA,
  TERRAIN_COLORS,
  TERRAIN_ICON_ALPHA,
  TERRAIN_ICON_PATHS,
  terrainOfMode,
} from '../theme.js';
import {
  CELL_SIZE,
  MOB_RADIUS,
  type Mob,
  type MovingObstacle,
  OBSTACLE_SIZE,
  type PatrolRoute,
  SECTOR_SIZE,
  type World,
  type WorldStats,
} from '../world/world.js';
import { FLOW_VECTORS, mobColor } from '../view/overlay.js';
import type { Viewport3d } from '../view/viewport3d.js';
import { contourSegments, cornerHeights, FLAT_SHADE, tileShade } from '../view/relief.js';
import { BRUSH_RADIUS } from '../world/elevation.js';
import { CrowdScene } from '../world/scene.js';
import { TERRAINS, type TerrainId, terrainByCost } from '../world/terrain.js';
import { CrowdPanel } from './CrowdPanel.js';
import { PerfPanel } from './PerfPanel.js';
import { ScenePanel } from './ScenePanel.js';
import { FooterBar } from './FooterBar.js';
import { PaintPanel } from './PaintPanel.js';
import { type Scene, SceneSwitch } from './SceneSwitch.js';
import { ShareButton } from './ShareButton.js';
import { drawCanvasTitle } from './canvasTitle.js';
import { ViewPanel } from './ViewPanel.js';

interface PathfinderCanvasProps {
  world: World;
  scene: Scene;
  onScene: (scene: Scene) => void;
  crowdBehaviour: boolean;
  onCrowdBehaviour: (enabled: boolean) => void;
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
  view3d: boolean;
  onView3d: (view3d: boolean) => void;
  onGenerateHills: () => void;
  onFlattenGround: () => void;
  status: string;
  onStats: (stats: WorldStats) => void;
  /** Called once the target has actually been placed. */
  onTargetPlaced: () => void;
  onShare: () => void;
  sceneImports: number;
}

const PREVIEW_GLIDE_MS = 35;

const CROSSHAIR_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="25" height="25"><path d="M12.5 2v8M12.5 15v8M2 12.5h8M15 12.5h8" stroke="#fff" stroke-opacity="0.5"/></svg>',
)}") 12 12, crosshair`;

const HINT_REST_MS = 1500;
const HINT_GAP = 20;
const HINT_TAIL_INSET = 15;

const PLACEMENT_HINTS: Record<Exclude<Mode, TerrainId>, readonly [verb: string, thing: string, erased: string]> = {
  target: ['Set', 'target', ''],
  start: ['Set', 'start', ''],
  mob: ['Place', 'mob', 'mob'],
  obstacle: ['Paint', 'wall', 'wall'],
  movingObstacle: ['Place', 'tramp', 'obstacle'],
  patrolObstacle: ['Set', 'patrol start', 'obstacle'],
  elevation: ['Raise', 'ground, right-click lowers', ''],
};

const CELL_PREVIEW_MODES: readonly Mode[] = ['target', 'start', 'obstacle'];

function snapsToCell(preview: Preview): boolean {
  return preview.eraseCandidate
    ? 'ne' in preview.eraseCandidate
    : terrainOfMode(preview.mode) !== null || CELL_PREVIEW_MODES.includes(preview.mode);
}

/** True for the modes that paint cells and keep painting while dragged. */
function isPaintMode(mode: Mode | null): boolean {
  return mode === 'obstacle' || mode === 'elevation' || terrainOfMode(mode) !== null;
}

export function PathfinderCanvas({
  world,
  scene,
  onScene,
  crowdBehaviour,
  onCrowdBehaviour,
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
  view3d,
  onView3d,
  onGenerateHills,
  onFlattenGround,
  status,
  onStats,
  onTargetPlaced,
  onShare,
  sceneImports,
}: PathfinderCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvas3dRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const hintTextRef = useRef<HTMLSpanElement>(null);

  // The render loop is started once; live props reach it through refs.
  const modeRef = useRef(mode);
  const showFlowRef = useRef(showFlow);
  const showTracesRef = useRef(showTraces);
  const showAnchorsRef = useRef(showAnchors);
  const view3dRef = useRef(view3d);
  const onStatsRef = useRef(onStats);
  const onTargetPlacedRef = useRef(onTargetPlaced);
  modeRef.current = mode;
  showFlowRef.current = showFlow;
  showTracesRef.current = showTraces;
  showAnchorsRef.current = showAnchors;
  view3dRef.current = view3d;
  onStatsRef.current = onStats;
  onTargetPlacedRef.current = onTargetPlaced;

  useEffect(() => {
    const canvas = canvasRef.current;
    const canvas3d = canvas3dRef.current;
    const container = containerRef.current;
    if (!canvas || !canvas3d || !container) {
      return;
    }
    const ctx = canvas.getContext('2d')!;
    const hint = hintRef.current!;
    const hintText = hintTextRef.current!;

    let width = 0;
    let height = 0;
    let viewport3d: Viewport3d | null = null;
    let viewport3dRequested = false;
    let disposed = false;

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
      world.resize(viewCols, viewRows);
      viewport3d?.resize(width, height);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    let painting = false;
    let erasing = false;
    // Last pointer position in canvas pixels; null while the pointer is off-canvas.
    let pointer: { x: number; y: number } | null = null;

    const activeViewport3d = (): Viewport3d | null => {
      if (!view3dRef.current) {
        return null;
      }
      if (!viewport3dRequested) {
        viewport3dRequested = true;
        import('../view/viewport3d.js').then(
          module => {
            if (!disposed) {
              viewport3d = new module.Viewport3d(canvas3d);
              viewport3d.resize(width, height);
            }
          },
          (cause: unknown) => console.error('3D view unavailable', cause),
        );
      }
      return viewport3d;
    };

    const toWorldPos = (screen: { x: number; y: number }): { x: number; y: number } | null => {
      const viewport = activeViewport3d();
      return viewport ? viewport.pick(screen.x, screen.y) : screen;
    };
    let lastPointerActivity = 0;
    let shownHint: string | null = null;
    let hintPrefersAbove = false;
    let hintPrefersLeft = false;

    const toCanvasPos = (e: PointerEvent): { x: number; y: number } => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const handlePointer = (e: PointerEvent, isDrag: boolean) => {
      const mode = modeRef.current;
      if (!mode) {
        return;
      }
      const position = toWorldPos(toCanvasPos(e));
      if (!position) {
        return;
      }
      const { x, y } = position;
      const terrain = terrainOfMode(mode);

      if (mode === 'elevation') {
        world.sculptGround(x, y, erasing ? -1 : 1);
        return;
      }

      // Right button erases the element the current mode places.
      if (erasing) {
        if (terrain) {
          world.eraseTerrain(x, y);
          return;
        }
        switch (mode) {
          case 'obstacle':
            world.eraseWall(x, y);
            break;
          case 'movingObstacle':
            if (!isDrag) {
              world.removeMovingObstacle(x, y);
            }
            break;
          case 'patrolObstacle':
            // A pending anchor falls first; only without one does the
            // click remove the patrol obstacle under the cursor.
            if (world.getPatrolAnchor()) {
              world.cancelPatrolAnchor();
            } else if (!isDrag) {
              world.removeMovingObstacle(x, y);
            }
            break;
          case 'mob':
            if (!isDrag) {
              world.removeMob(x, y);
            }
            break;
        }
        return;
      }

      if (terrain) {
        world.paintTerrain(x, y, terrain);
        return;
      }

      switch (mode) {
        case 'target':
          if (world.setTargetAt(x, y)) {
            onTargetPlacedRef.current();
          }
          break;
        case 'start':
          if (world instanceof CrowdScene) {
            world.setStartAt(x, y);
          }
          break;
        case 'mob':
          if (!isDrag) {
            world.addMob(x, y);
          }
          break;
        case 'obstacle':
          world.paintWall(x, y);
          break;
        case 'movingObstacle':
          if (!isDrag) {
            world.addMovingObstacle(x, y);
          }
          break;
        case 'patrolObstacle':
          // First click anchors endpoint A, the second spawns the obstacle.
          if (!isDrag) {
            world.addPatrolObstacle(x, y);
          }
          break;
      }
    };

    const onDown = (e: PointerEvent) => {
      // Bitmask instead of e.button: a second button pressed mid-drag
      // must not silently cancel the first button's drag mode.
      painting = (e.buttons & 1) !== 0;
      erasing = (e.buttons & 2) !== 0;
      lastPointerActivity = performance.now();
      if (painting || erasing) {
        handlePointer(e, false);
      }
    };
    const onMove = (e: PointerEvent) => {
      pointer = toCanvasPos(e);
      lastPointerActivity = performance.now();
      if (erasing) {
        if (isPaintMode(modeRef.current)) {
          handlePointer(e, true);
        }
        return;
      }
      if (painting && isPaintMode(modeRef.current)) {
        handlePointer(e, true);
      }
    };
    const onUp = (e: PointerEvent) => {
      // Keep a drag alive while its button is still held.
      painting = (e.buttons & 1) !== 0;
      erasing = (e.buttons & 2) !== 0;
    };
    const onLeave = () => {
      pointer = null;
    };
    const onContextMenu = (e: Event) => e.preventDefault();

    for (const target of [canvas, canvas3d]) {
      target.addEventListener('pointerdown', onDown);
      target.addEventListener('pointermove', onMove);
      target.addEventListener('pointerleave', onLeave);
      target.addEventListener('contextmenu', onContextMenu);
    }
    window.addEventListener('pointerup', onUp);
    // Touch: the OS can take over the gesture (edge swipe, notification)
    // and fire pointercancel instead of pointerup — end the drag then too.
    window.addEventListener('pointercancel', onUp);

    let raf = 0;
    let lastFrame = performance.now();
    let lastStats: WorldStats | null = null;
    let glide: { x: number; y: number } | null = null;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const perf = world.getPerf();

    const frame = (now: number) => {
      const dt = now - lastFrame;
      lastFrame = now;
      perf.frame(dt, now);

      perf.begin('Sim');
      world.step(dt, now);
      perf.end('Sim');

      const viewport = activeViewport3d();
      const cursor = pointer && toWorldPos(pointer);
      const preview = cursor && modeRef.current ? evaluatePreview(world, modeRef.current, cursor.x, cursor.y) : null;
      const cell =
        cursor && !viewport
          ? { x: Math.floor(cursor.x / CELL_SIZE) * CELL_SIZE, y: Math.floor(cursor.y / CELL_SIZE) * CELL_SIZE }
          : null;
      const follow = reducedMotion.matches ? 1 : 1 - Math.exp(-dt / PREVIEW_GLIDE_MS);
      glide =
        cell && (glide ? { x: glide.x + (cell.x - glide.x) * follow, y: glide.y + (cell.y - glide.y) * follow } : cell);
      const previewOffset = cell && glide ? { x: glide.x - cell.x, y: glide.y - cell.y } : { x: 0, y: 0 };

      perf.begin('Draw');
      canvas.style.visibility = viewport ? 'hidden' : 'visible';
      canvas3d.style.display = viewport ? 'block' : 'none';
      if (viewport) {
        viewport.setToolActive(modeRef.current !== null);
        viewport.render(world, { showFlow: showFlowRef.current, showTraces: showTracesRef.current }, preview);
      } else {
        draw(
          ctx,
          world,
          width,
          height,
          showFlowRef.current,
          showTracesRef.current,
          showAnchorsRef.current,
          preview,
          previewOffset,
        );
      }
      perf.end('Draw');

      // Pointer over an object right-click removes, not-allowed when placing is impossible.
      canvas.style.cursor = preview?.eraseCandidate
        ? 'pointer'
        : preview && !preview.valid
          ? 'not-allowed'
          : CROSSHAIR_CURSOR;
      canvas3d.style.cursor = canvas.style.cursor;

      const resting = pointer && !painting && !erasing && now - lastPointerActivity > HINT_REST_MS;
      const nextHint = resting && preview ? previewHint(preview, world instanceof CrowdScene) : null;
      if (nextHint !== shownHint) {
        if (!shownHint) {
          hintPrefersAbove = Math.random() < 0.5;
          hintPrefersLeft = Math.random() < 0.5;
        }
        shownHint = nextHint;
        hintText.textContent = nextHint;
        hint.style.opacity = nextHint ? '1' : '0';
        if (nextHint) {
          hint.dataset.click = preview?.eraseCandidate ? 'right' : 'left';
        } else {
          delete hint.dataset.click;
        }
      }
      if (nextHint && pointer) {
        const fitsAbove = pointer.y - HINT_GAP - hint.offsetHeight > 0;
        const fitsBelow = pointer.y + HINT_GAP + hint.offsetHeight < height;
        const fitsLeft = pointer.x + HINT_TAIL_INSET - hint.offsetWidth > 0;
        const fitsRight = pointer.x - HINT_TAIL_INSET + hint.offsetWidth < width;
        const above = hintPrefersAbove ? fitsAbove || !fitsBelow : !fitsBelow && fitsAbove;
        const left = hintPrefersLeft ? fitsLeft || !fitsRight : !fitsRight && fitsLeft;
        hint.dataset.vertical = above ? 'above' : 'below';
        hint.dataset.horizontal = left ? 'left' : 'right';
        const x = left ? `calc(${pointer.x + HINT_TAIL_INSET}px - 100%)` : `${pointer.x - HINT_TAIL_INSET}px`;
        const y = above ? `calc(${pointer.y - HINT_GAP}px - 100%)` : `${pointer.y + HINT_GAP}px`;
        hint.style.transform = `translate(${x}, ${y})`;
      }

      const stats = world.getStats();
      if (
        !lastStats ||
        stats.mobs !== lastStats.mobs ||
        stats.obstacles !== lastStats.obstacles ||
        stats.blocked !== lastStats.blocked ||
        stats.hasTarget !== lastStats.hasTarget
      ) {
        lastStats = stats;
        onStatsRef.current(stats);
      }

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      for (const target of [canvas, canvas3d]) {
        target.removeEventListener('pointerdown', onDown);
        target.removeEventListener('pointermove', onMove);
        target.removeEventListener('pointerleave', onLeave);
        target.removeEventListener('contextmenu', onContextMenu);
      }
      disposed = true;
      viewport3d?.dispose();
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [world]);

  return (
    <div ref={containerRef} className="relative min-w-0 flex-1">
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="relative">
          <canvas ref={canvasRef} className="block cursor-none touch-none" />
          <canvas ref={canvas3dRef} className="absolute inset-0 hidden size-full touch-none" />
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
        scene={scene}
        onScene={onScene}
        crowdBehaviour={crowdBehaviour}
        onCrowdBehaviour={onCrowdBehaviour}
      />
      <PaintPanel
        scene={scene}
        onReset={onReset}
        mode={mode}
        onMode={onMode}
        mazeActive={mazeActive}
        onToggleLabyrinth={onToggleLabyrinth}
        onScatterWalls={onScatterWalls}
        scatterHint={scatterHint}
        onGenerateHills={onGenerateHills}
        onFlattenGround={onFlattenGround}
      />
      <ViewPanel
        showFlow={showFlow}
        onShowFlow={onShowFlow}
        showTraces={showTraces}
        onShowTraces={onShowTraces}
        showAnchors={showAnchors}
        onShowAnchors={onShowAnchors}
        view3d={view3d}
        onView3d={onView3d}
        status={status}
      />
      {world instanceof CrowdScene && <ScenePanel scene={world} />}
      {world instanceof CrowdScene && <CrowdPanel key={sceneImports} world={world} />}
      <div className="absolute right-3.5 bottom-3.5 flex items-end gap-2">
        <PerfPanel world={world} />
      </div>
      <FooterBar>
        <ShareButton key={scene} world={world} onShare={onShare} />
      </FooterBar>
    </div>
  );
}

/**
 * What the mode under the cursor would do there: place its object (valid or
 * not), or right-click-remove the object underneath. Drives both the preview
 * overlay and the cursor style.
 */
export interface Preview {
  readonly mode: Mode;
  readonly x: number;
  readonly y: number;
  /** True when the mode's object can be placed at this position. */
  readonly valid: boolean;
  /** Wall or terrain cell / moving obstacle / mob that right-click would remove here. */
  readonly eraseCandidate: Waypoint | MovingObstacle | Mob | null;
  /** Pending patrol anchor, when the mode is mid-placement. */
  readonly patrolAnchor: { x: number; y: number } | null;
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

function previewHint({ mode, valid, eraseCandidate, patrolAnchor }: Preview, crowds: boolean): string | null {
  if (!valid && !eraseCandidate) {
    return null;
  }
  const terrain = TERRAINS.find(t => t.id === mode);
  if (terrain) {
    const name = terrain.label.toLowerCase();
    return eraseCandidate ? `Right-click to erase ${name}` : `Paint ${name}, cost ${terrain.cost}`;
  }
  const [verb, placed, erased] = PLACEMENT_HINTS[mode as Exclude<Mode, TerrainId>];
  const thing =
    mode === 'target' && crowds ? 'the goal' : mode === 'patrolObstacle' && patrolAnchor ? 'the patrol end' : placed;
  if (eraseCandidate) {
    return `Remove ${erased}`;
  }
  return `${verb} ${thing}`;
}

function evaluatePreview(world: World, mode: Mode, x: number, y: number): Preview | null {
  let valid = false;
  let eraseCandidate: Preview['eraseCandidate'] = null;

  const terrain = terrainOfMode(mode);
  if (terrain) {
    valid = world.canPlaceTerrain(x, y);
    eraseCandidate = world.terrainAt(x, y, terrain);
    return { mode, x, y, valid, eraseCandidate, patrolAnchor: world.getPatrolAnchor() };
  }

  switch (mode) {
    case 'target':
    case 'start':
      valid = world.canPlaceTarget(x, y);
      break;
    case 'elevation':
      valid = x >= 0 && y >= 0 && x < world.getCols() * CELL_SIZE && y < world.getRows() * CELL_SIZE;
      break;
    case 'mob':
      valid = world.canPlaceMob(x, y);
      eraseCandidate = world.mobAt(x, y);
      break;
    case 'obstacle':
      valid = world.canPlaceWall(x, y);
      eraseCandidate = world.wallAt(x, y);
      break;
    case 'movingObstacle':
      valid = world.canPlaceMovingObstacle(x, y);
      eraseCandidate = world.movingObstacleAt(x, y);
      break;
    case 'patrolObstacle':
      valid = world.canPlacePatrolObstacle(x, y);
      eraseCandidate = world.getPatrolAnchor() ? null : world.movingObstacleAt(x, y);
      break;
  }

  return { mode, x, y, valid, eraseCandidate, patrolAnchor: world.getPatrolAnchor() };
}

function draw(
  ctx: CanvasRenderingContext2D,
  world: World,
  width: number,
  height: number,
  showFlow: boolean,
  showTraces: boolean,
  showAnchors: boolean,
  preview: Preview | null,
  previewOffset: { x: number; y: number },
): void {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, width, height);
  drawCanvasTitle(ctx, width);

  drawTerrain(ctx, world);
  drawRelief(ctx, world);
  drawGrid(ctx, width, height);

  const grid = world.getGrid();
  if (grid) {
    drawSectorBorders(ctx, grid, width, height);
    if (showFlow) {
      drawFlowField(ctx, world, grid);
    }
  }

  drawWalls(ctx, world);
  drawObstacles(ctx, world);
  drawTarget(ctx, world);
  if (world instanceof CrowdScene) {
    drawGroups(ctx, world);
  }
  if (showTraces) {
    drawPatrolRoutes(ctx, world);
    drawTraces(ctx, world);
  }
  if (showAnchors) {
    drawAnchors(ctx, world);
  }
  drawMobs(ctx, world);
  if (preview) {
    ctx.save();
    if (snapsToCell(preview)) {
      ctx.translate(previewOffset.x, previewOffset.y);
    }
    drawPreview(ctx, preview);
    ctx.restore();
  }
}

function drawGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= width; x += CELL_SIZE) {
    const lineX = Math.min(x + 0.5, width - 0.5);
    ctx.moveTo(lineX, 0);
    ctx.lineTo(lineX, height);
  }
  for (let y = 0; y <= height; y += CELL_SIZE) {
    const lineY = Math.min(y + 0.5, height - 0.5);
    ctx.moveTo(0, lineY);
    ctx.lineTo(width, lineY);
  }
  ctx.stroke();
}

function drawSectorBorders(ctx: CanvasRenderingContext2D, grid: Grid, width: number, height: number): void {
  const size = grid.getSize();
  const step = SECTOR_SIZE * CELL_SIZE;
  ctx.strokeStyle = COLORS.sector;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= size.width; x++) {
    ctx.moveTo(x * step + 0.5, 0);
    ctx.lineTo(x * step + 0.5, height);
  }
  for (let y = 0; y <= size.height; y++) {
    ctx.moveTo(0, y * step + 0.5);
    ctx.lineTo(width, y * step + 0.5);
  }
  ctx.stroke();
}

/** The library's flow fields of the routes in use — one short stroke per pathable cell. */
function drawFlowField(ctx: CanvasRenderingContext2D, world: World, grid: Grid): void {
  const fields = world.getFlowOverlay();
  if (fields.size === 0) {
    return;
  }

  ctx.lineWidth = 1;
  for (const sector of grid.getSectors()) {
    const cells = fields.get(sector.getId());
    if (!cells) {
      continue;
    }

    const position = sector.getPosition();
    const originX = position.x * SECTOR_SIZE * CELL_SIZE;
    const originY = position.y * SECTOR_SIZE * CELL_SIZE;

    for (let y = 0; y < SECTOR_SIZE; y++) {
      for (let x = 0; x < SECTOR_SIZE; x++) {
        const cell = cells[x + y * SECTOR_SIZE]!;
        if ((cell & FLOW_PATHABLE_MASK) === 0) {
          continue;
        }

        const [dx, dy] = FLOW_VECTORS[cell & FLOW_DIR_MASK] ?? [0, 0];
        const cx = originX + x * CELL_SIZE + CELL_SIZE / 2;
        const cy = originY + y * CELL_SIZE + CELL_SIZE / 2;

        // Cells with line of sight to the target get the brighter stroke.
        ctx.strokeStyle = (cell & FLOW_LOS_MASK) !== 0 ? COLORS.flowStrong : COLORS.flow;
        ctx.beginPath();
        ctx.moveTo(cx - dx * 6, cy - dy * 6);
        ctx.lineTo(cx + dx * 8, cy + dy * 8);
        ctx.stroke();
      }
    }
  }
}

/** Painted terrain, one translucent path per terrain type. Cells under a wall are left to the wall. */
function drawTerrain(ctx: CanvasRenderingContext2D, world: World): void {
  const terrain = world.getTerrain();
  const walls = world.getStaticCost();
  const cols = world.getCols();
  const paths = new Map<TerrainId, Path2D>();
  const cells: { id: TerrainId; x: number; y: number }[] = [];
  for (let i = 0; i < terrain.length; i++) {
    const cost = terrain[i]!;
    if (cost === COST_MIN || walls[i] === COST_IMPASSABLE) {
      continue;
    }
    const type = terrainByCost(cost);
    if (!type) {
      continue;
    }
    let path = paths.get(type.id);
    if (!path) {
      path = new Path2D();
      paths.set(type.id, path);
    }
    const x = (i % cols) * CELL_SIZE;
    const y = Math.floor(i / cols) * CELL_SIZE;
    path.rect(x, y, CELL_SIZE, CELL_SIZE);
    cells.push({ id: type.id, x, y });
  }
  if (paths.size === 0) {
    return;
  }
  ctx.globalAlpha = TERRAIN_ALPHA;
  for (const [id, path] of paths) {
    ctx.fillStyle = TERRAIN_COLORS[id];
    ctx.fill(path);
  }
  ctx.globalAlpha = TERRAIN_ICON_ALPHA;
  for (const { id, x, y } of cells) {
    ctx.drawImage(terrainSprite(id), x, y, CELL_SIZE, CELL_SIZE);
  }
  ctx.globalAlpha = 1;
}

const RELIEF_SHADE_LEVELS = 8;
const RELIEF_SHADE_ALPHA = 0.5;
const CLIFF_ALPHA = 0.55;

interface ReliefPaths {
  readonly key: string;
  readonly lit: readonly Path2D[];
  readonly shaded: readonly Path2D[];
  readonly contours: Path2D;
  readonly cliffs: Path2D;
}

const reliefPathsByWorld = new WeakMap<World, ReliefPaths>();

function drawRelief(ctx: CanvasRenderingContext2D, world: World): void {
  const cols = world.getCols();
  const rows = world.getRows();
  const key = `${world.getHeightsVersion()}:${cols}x${rows}`;
  let reliefPaths = reliefPathsByWorld.get(world);
  if (reliefPaths?.key !== key) {
    reliefPaths = buildReliefPaths(world, cols, rows, key);
    reliefPathsByWorld.set(world, reliefPaths);
  }
  const { lit, shaded, contours, cliffs } = reliefPaths;
  for (let level = 1; level <= RELIEF_SHADE_LEVELS; level++) {
    const alpha = (level / RELIEF_SHADE_LEVELS) * RELIEF_SHADE_ALPHA;
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha / 2})`;
    ctx.fill(lit[level]!);
    ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
    ctx.fill(shaded[level]!);
  }
  ctx.globalAlpha = CLIFF_ALPHA;
  ctx.fillStyle = COLORS.cliff;
  ctx.fill(cliffs);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = COLORS.contour;
  ctx.lineWidth = 1;
  ctx.stroke(contours);
}

function buildReliefPaths(world: World, cols: number, rows: number, key: string): ReliefPaths {
  const lit = Array.from({ length: RELIEF_SHADE_LEVELS + 1 }, () => new Path2D());
  const shaded = Array.from({ length: RELIEF_SHADE_LEVELS + 1 }, () => new Path2D());
  const contours = new Path2D();
  const cliffs = new Path2D();
  const corners = cornerHeights(world.getHeights(), cols, rows);
  for (let se = 0; se < rows; se++) {
    for (let ne = 0; ne < cols; ne++) {
      const x = ne * CELL_SIZE;
      const y = se * CELL_SIZE;
      if (world.isCliffCell(ne, se)) {
        cliffs.rect(x, y, CELL_SIZE, CELL_SIZE);
      }
      const deviation = tileShade(corners, cols, ne, se) / FLAT_SHADE - 1;
      const level = Math.min(RELIEF_SHADE_LEVELS, Math.round(Math.abs(deviation) * RELIEF_SHADE_LEVELS));
      if (level > 0) {
        (deviation > 0 ? lit : shaded)[level]!.rect(x, y, CELL_SIZE, CELL_SIZE);
      }
    }
  }
  const segments = contourSegments(corners, cols, rows, 1);
  for (let i = 0; i < segments.length; i += 4) {
    contours.moveTo(segments[i]! * CELL_SIZE, segments[i + 1]! * CELL_SIZE);
    contours.lineTo(segments[i + 2]! * CELL_SIZE, segments[i + 3]! * CELL_SIZE);
  }
  return { key, lit, shaded, contours, cliffs };
}

const TERRAIN_ICON_SIZE = 18;
const terrainSprites = new Map<string, HTMLCanvasElement>();

function terrainSprite(id: TerrainId): HTMLCanvasElement {
  const key = `${id}@${devicePixelRatio}`;
  const cached = terrainSprites.get(key);
  if (cached) {
    return cached;
  }
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = Math.ceil(CELL_SIZE * devicePixelRatio);
  const spriteContext = sprite.getContext('2d')!;
  const iconPixels = TERRAIN_ICON_SIZE * devicePixelRatio;
  spriteContext.translate((sprite.width - iconPixels) / 2, (sprite.height - iconPixels) / 2);
  spriteContext.scale(iconPixels / 24, iconPixels / 24);
  spriteContext.strokeStyle = COLORS.bg;
  spriteContext.lineWidth = 2;
  spriteContext.lineCap = 'round';
  spriteContext.lineJoin = 'round';
  for (const d of TERRAIN_ICON_PATHS[id]) {
    spriteContext.stroke(new Path2D(d));
  }
  terrainSprites.set(key, sprite);
  return sprite;
}

function drawWalls(ctx: CanvasRenderingContext2D, world: World): void {
  const costs = world.getStaticCost();
  const cols = world.getCols();
  ctx.fillStyle = COLORS.obstacle;
  ctx.globalAlpha = 0.85;
  for (let i = 0; i < costs.length; i++) {
    if (costs[i] !== COST_IMPASSABLE) {
      continue;
    }
    const x = (i % cols) * CELL_SIZE;
    const y = Math.floor(i / cols) * CELL_SIZE;
    ctx.fillRect(x + 1, y + 1, CELL_SIZE - 2, CELL_SIZE - 2);
  }
  ctx.globalAlpha = 1;
}

function drawObstacles(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.fillStyle = COLORS.obstacleMoving;
  ctx.strokeStyle = COLORS.obstacleMoving;
  for (const o of world.getObstacles()) {
    if (o.patrol) {
      drawPatrol(ctx, o, o.patrol);
    } else {
      drawTramp(ctx, o);
    }
  }
  ctx.globalAlpha = 1;
}

function drawObstacleRing(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.globalAlpha = 0.2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, radius - 1, 0, Math.PI * 2);
  ctx.stroke();
}

function drawTramp(ctx: CanvasRenderingContext2D, tramp: MovingObstacle): void {
  const radius = tramp.size / 2;
  drawObstacleRing(ctx, tramp.x, tramp.y, radius);
  ctx.beginPath();
  ctx.arc(
    tramp.x + Math.cos(tramp.angle) * radius * 0.45,
    tramp.y + Math.sin(tramp.angle) * radius * 0.45,
    3.5,
    0,
    Math.PI * 2,
  );
  ctx.fill();
}

function drawPatrol(ctx: CanvasRenderingContext2D, patrol: MovingObstacle, route: PatrolRoute): void {
  const radius = patrol.size / 2;
  const reach = radius * 0.5;
  const head = radius * 0.3;
  drawObstacleRing(ctx, patrol.x, patrol.y, radius);
  ctx.save();
  ctx.translate(patrol.x, patrol.y);
  ctx.rotate(Math.atan2(route.by - route.ay, route.bx - route.ax));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-reach, 0);
  ctx.lineTo(reach, 0);
  ctx.moveTo(reach - head, -head);
  ctx.lineTo(reach, 0);
  ctx.lineTo(reach - head, head);
  ctx.moveTo(-reach + head, -head);
  ctx.lineTo(-reach, 0);
  ctx.lineTo(-reach + head, head);
  ctx.stroke();
  ctx.restore();
}

/** Routes of patrolling obstacles: thin dashed line between both endpoints. */
function drawPatrolRoutes(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.strokeStyle = COLORS.obstacleMoving;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 6]);

  for (const o of world.getObstacles()) {
    const route = o.patrol;
    if (!route) {
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(route.ax, route.ay);
    ctx.lineTo(route.bx, route.by);
    ctx.stroke();
  }

  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

function drawTarget(ctx: CanvasRenderingContext2D, world: World): void {
  const target = world.getTarget();
  if (!target) {
    return;
  }

  const cx = target.ne * CELL_SIZE + CELL_SIZE / 2;
  const cy = target.se * CELL_SIZE + CELL_SIZE / 2;
  const pulse = 6 + Math.sin(world.getElapsedMs() * 0.005) * 3;

  ctx.strokeStyle = COLORS.target;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 10 + pulse, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = COLORS.target;
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fill();
}

/** The cells each mob will pass through, traced along its route. */
function drawTraces(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);

  for (const mob of world.getMobs()) {
    if (mob.trace.length < 2) {
      continue;
    }
    ctx.strokeStyle = mobColor(world, mob);
    ctx.beginPath();
    ctx.moveTo(mob.x, mob.y);
    for (let i = 1; i < mob.trace.length; i++) {
      const cell = mob.trace[i]!;
      ctx.lineTo(cell.ne * CELL_SIZE + CELL_SIZE / 2, cell.se * CELL_SIZE + CELL_SIZE / 2);
    }
    ctx.stroke();
  }

  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

function drawAnchors(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.lineWidth = 1;
  for (const mob of world.getMobs()) {
    const anchors = world.agentAnchors(mob);
    if (!anchors) {
      continue;
    }
    ctx.strokeStyle = mobColor(world, mob);
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    if (anchors.target) {
      const { x, y } = anchors.target;
      ctx.moveTo(x - 3, y - 3);
      ctx.lineTo(x + 3, y + 3);
      ctx.moveTo(x + 3, y - 3);
      ctx.lineTo(x - 3, y + 3);
    }
    ctx.moveTo(anchors.home.x + 4, anchors.home.y);
    ctx.arc(anchors.home.x, anchors.home.y, 4, 0, Math.PI * 2);
    ctx.stroke();
    if (world.agentState(mob) === 'YIELDING') {
      ctx.strokeStyle = COLORS.yielding;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.moveTo(mob.x, mob.y);
      ctx.lineTo(anchors.home.x, anchors.home.y);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function drawGroups(ctx: CanvasRenderingContext2D, scene: CrowdScene): void {
  const selected = scene.getSelectedGroup();
  const center = (c: Waypoint) => [c.ne * CELL_SIZE + CELL_SIZE / 2, c.se * CELL_SIZE + CELL_SIZE / 2] as const;
  for (const group of scene.getGroups()) {
    const active = group.id === selected;
    const [sx, sy] = center(group.start);
    const [gx, gy] = center(group.goal);
    ctx.strokeStyle = group.color;
    ctx.fillStyle = group.color;
    ctx.globalAlpha = active ? 0.9 : 0.45;
    ctx.lineWidth = active ? 2 : 1.5;

    if (active) {
      ctx.setLineDash([2, 6]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(gx, gy);
      ctx.stroke();
    }
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(sx, sy, CELL_SIZE * 0.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(gx, gy, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(gx, gy, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(group.name, sx + CELL_SIZE * 0.9, sy - CELL_SIZE * 0.6);
  }
  ctx.globalAlpha = 1;
}

function drawMobs(ctx: CanvasRenderingContext2D, world: World): void {
  for (const mob of world.getMobs()) {
    ctx.fillStyle = world.agentState(mob) === 'YIELDING' ? COLORS.yielding : mobColor(world, mob);
    ctx.globalAlpha = mob.blocked ? 0.4 : 1;
    ctx.beginPath();
    ctx.arc(mob.x, mob.y, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Shape the mode would place at the cursor, tinted by placement validity. */
function drawPreview(ctx: CanvasRenderingContext2D, preview: Preview): void {
  const stroke = preview.valid ? (MODES.find(m => m.id === preview.mode)?.color ?? PREVIEW_OK) : PREVIEW_BAD;
  const fill = preview.valid ? PREVIEW_OK_FILL : PREVIEW_BAD_FILL;

  if (preview.eraseCandidate) {
    drawEraseHighlight(ctx, preview.eraseCandidate);
    return;
  }

  ctx.strokeStyle = stroke;
  ctx.fillStyle = fill;
  ctx.lineWidth = 2;

  const terrain = terrainOfMode(preview.mode);
  if (terrain) {
    // The cell in the terrain's own color, so the brush shows what it paints.
    const cx = Math.floor(preview.x / CELL_SIZE) * CELL_SIZE;
    const cy = Math.floor(preview.y / CELL_SIZE) * CELL_SIZE;
    if (preview.valid) {
      ctx.fillStyle = TERRAIN_COLORS[terrain];
      ctx.globalAlpha = TERRAIN_ALPHA;
    }
    ctx.fillRect(cx + 1, cy + 1, CELL_SIZE - 2, CELL_SIZE - 2);
    if (preview.valid) {
      ctx.globalAlpha = TERRAIN_ICON_ALPHA;
      ctx.drawImage(terrainSprite(terrain), cx, cy, CELL_SIZE, CELL_SIZE);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    ctx.strokeRect(cx + 1.5, cy + 1.5, CELL_SIZE - 3, CELL_SIZE - 3);
    return;
  }

  switch (preview.mode) {
    case 'target':
    case 'start':
      drawTargetPreview(ctx, preview.x, preview.y);
      break;
    case 'mob':
      drawMobPreview(ctx, preview.x, preview.y);
      break;
    case 'obstacle':
      drawWallPreview(ctx, preview.x, preview.y);
      break;
    case 'movingObstacle':
      drawObstaclePreview(ctx, preview.x, preview.y);
      break;
    case 'patrolObstacle':
      drawPatrolObstaclePreview(ctx, preview.x, preview.y, preview.patrolAnchor);
      break;
    case 'elevation':
      ctx.beginPath();
      ctx.arc(preview.x, preview.y, BRUSH_RADIUS * CELL_SIZE, 0, Math.PI * 2);
      ctx.stroke();
      break;
  }
}

/**
 * Patrol placement preview: the pending anchor with a dashed line to the
 * cursor plus the endpoint box there — green when the second click would
 * spawn, red otherwise. Without an anchor only the endpoint box shows.
 */
function drawPatrolObstaclePreview(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  anchor: { x: number; y: number } | null,
): void {
  if (anchor) {
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(anchor.x, anchor.y);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  drawObstaclePreview(ctx, x, y);
}

/** Target ring preview snapped to the cell under the cursor. */
function drawTargetPreview(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const cx = Math.floor(x / CELL_SIZE) * CELL_SIZE + CELL_SIZE / 2;
  const cy = Math.floor(y / CELL_SIZE) * CELL_SIZE + CELL_SIZE / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fill();
}

function drawMobPreview(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y, MOB_RADIUS, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, MOB_RADIUS - 3, 0, Math.PI * 2);
  ctx.fill();
}

function drawWallPreview(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const cx = Math.floor(x / CELL_SIZE) * CELL_SIZE;
  const cy = Math.floor(y / CELL_SIZE) * CELL_SIZE;
  ctx.fillRect(cx + 1, cy + 1, CELL_SIZE - 2, CELL_SIZE - 2);
  ctx.lineWidth = 1;
  ctx.strokeRect(cx + 1.5, cy + 1.5, CELL_SIZE - 3, CELL_SIZE - 3);
}

function drawObstaclePreview(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.arc(x, y, OBSTACLE_SIZE / 2 - 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/** Outline of the object right-click would remove, in red. */
function drawEraseHighlight(ctx: CanvasRenderingContext2D, candidate: Waypoint | MovingObstacle | Mob): void {
  ctx.strokeStyle = PREVIEW_BAD;
  ctx.lineWidth = 2;

  if ('ne' in candidate) {
    const cx = candidate.ne * CELL_SIZE;
    const cy = candidate.se * CELL_SIZE;
    ctx.strokeRect(cx + 1.5, cy + 1.5, CELL_SIZE - 3, CELL_SIZE - 3);
  } else if ('size' in candidate) {
    ctx.beginPath();
    ctx.arc(candidate.x, candidate.y, candidate.size / 2 + 1, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(candidate.x, candidate.y, MOB_RADIUS + 3, 0, Math.PI * 2);
    ctx.stroke();
  }
}
