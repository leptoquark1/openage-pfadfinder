import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from './components/ConfirmDialog.js';
import { PathfinderCanvas } from './components/PathfinderCanvas.js';
import { ShareDialog } from './components/ShareDialog.js';
import type { Scene } from './components/SceneSwitch.js';
import { WelcomeDialog } from './components/WelcomeDialog.js';
import { isUnseen, markSeen, WELCOME_KEY } from './seen.js';
import type { Mode } from './theme.js';
import { CrowdScene } from './world/scene.js';
import { decodeShareHash, SHARE_HASH_PREFIX, type SharedScene } from './world/share.js';
import { World, type WorldStats } from './world/world.js';

const EMPTY_STATS: WorldStats = { mobs: 0, obstacles: 0, blocked: 0, hasTarget: false };

export function App() {
  const sandbox = useMemo(() => {
    const world = new World();
    world.setCrowdHandling(false);
    return world;
  }, []);
  const crowds = useMemo(() => new CrowdScene(), []);
  const [scene, setScene] = useState<Scene>('sandbox');
  const world = scene === 'crowds' ? crowds : sandbox;
  const [mode, setMode] = useState<Mode | null>('target');
  // Last mode other than "target" — active again once a target has been placed.
  const lastDrawMode = useRef<Exclude<Mode, 'target'>>('mob');
  const [showFlow, setShowFlow] = useState(true);
  const [showTraces, setShowTraces] = useState(true);
  const [showAnchors, setShowAnchors] = useState(false);
  const [crowdBehaviour, setCrowdBehaviour] = useState(false);
  const [view3d, setView3d] = useState(false);
  const [hillsConfirm, setHillsConfirm] = useState(false);
  const [mazeActive, setMazeActive] = useState(false);
  // Obstacles the labyrinth would remove, while its confirmation is open.
  const [mazeConfirm, setMazeConfirm] = useState<{ walls: number; moving: number } | null>(null);
  const [stats, setStats] = useState<WorldStats>(EMPTY_STATS);
  const [showWelcome, setShowWelcome] = useState(() => isUnseen(WELCOME_KEY));
  const [shareOpen, setShareOpen] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [sceneImports, setSceneImports] = useState(0);

  const openShare = useCallback(() => {
    setShareError(null);
    setShareOpen(true);
  }, []);

  const handleCrowdBehaviour = useCallback(
    (enabled: boolean) => {
      sandbox.setCrowdHandling(enabled);
      setCrowdBehaviour(enabled);
    },
    [sandbox],
  );

  const closeShare = useCallback(() => setShareOpen(false), []);

  const handleWelcomeDone = useCallback(() => {
    markSeen(WELCOME_KEY);
    setShowWelcome(false);
  }, []);

  const handleMode = useCallback(
    (next: Mode | null) => {
      const selected = next === mode ? null : next;
      // Leaving patrol mode abandons a half-placed route.
      if (mode === 'patrolObstacle' && selected !== 'patrolObstacle') {
        world.cancelPatrolAnchor();
      }
      if (selected && selected !== 'target') {
        lastDrawMode.current = selected;
      }
      setMode(selected);
    },
    [mode, world],
  );

  useEffect(() => {
    const deselectOnEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) {
        handleMode(null);
      }
    };
    window.addEventListener('keydown', deselectOnEscape);
    return () => window.removeEventListener('keydown', deselectOnEscape);
  }, [handleMode]);

  const handleTargetPlaced = useCallback(() => {
    if (scene === 'sandbox') {
      setMode(lastDrawMode.current);
    }
  }, [scene]);

  const handleScene = useCallback(
    (next: Scene) => {
      world.cancelPatrolAnchor();
      setScene(next);
      setMazeActive((next === 'crowds' ? crowds : sandbox).hasLabyrinth());
      setStats(EMPTY_STATS);
      if (next === 'crowds' && mode === 'mob') {
        setMode('start');
      }
      if (next === 'sandbox' && mode === 'start') {
        setMode('target');
      }
    },
    [world, crowds, sandbox, mode],
  );

  const importScene = useCallback(
    (shared: SharedScene) => {
      const sharedScene = shared.scene === 'crowds' ? 'crowds' : 'sandbox';
      (sharedScene === 'crowds' ? crowds : sandbox).importScene(shared);
      setCrowdBehaviour(sandbox.hasCrowdHandling());
      if (sharedScene !== scene) {
        handleScene(sharedScene);
      }
      setMazeActive(false);
      setStats(EMPTY_STATS);
      setSceneImports(count => count + 1);
    },
    [crowds, sandbox, scene, handleScene],
  );

  useEffect(() => {
    const { hash, pathname, search } = window.location;
    if (!hash.startsWith(SHARE_HASH_PREFIX)) {
      return;
    }
    window.history.replaceState(null, '', `${pathname}${search}`);
    decodeShareHash(hash).then(importScene, (cause: unknown) => {
      setShareError(cause instanceof Error ? cause.message : String(cause));
      setShareOpen(true);
    });
  }, [importScene]);

  const handleReset = useCallback(() => {
    world.reset();
    setMazeActive(false);
    setStats(EMPTY_STATS);
    if (scene === 'sandbox') {
      setMode('target');
    }
  }, [world, scene]);

  const generateLabyrinth = useCallback(() => {
    world.generateLabyrinth();
    // The world may decline to generate (too small), so read the state back.
    setMazeActive(world.hasLabyrinth());
  }, [world]);

  const handleToggleLabyrinth = useCallback(() => {
    if (world.hasLabyrinth()) {
      world.removeLabyrinth();
      setMazeActive(false);
      return;
    }
    // The labyrinth replaces every obstacle — ask first if there are any.
    const moving = world.getObstacles().length;
    const walls = world.getStats().obstacles - moving;
    if (walls + moving > 0) {
      setMazeConfirm({ walls, moving });
      return;
    }
    generateLabyrinth();
  }, [world, generateLabyrinth]);

  const handleConfirmLabyrinth = useCallback(() => {
    setMazeConfirm(null);
    generateLabyrinth();
  }, [generateLabyrinth]);

  const handleCancelLabyrinth = useCallback(() => {
    setMazeConfirm(null);
  }, []);

  const handleGenerateHills = useCallback(() => {
    if (world.hasHeights()) {
      setHillsConfirm(true);
      return;
    }
    world.generateHills();
  }, [world]);

  const handleConfirmHills = useCallback(() => {
    setHillsConfirm(false);
    world.generateHills();
  }, [world]);

  const handleCancelHills = useCallback(() => {
    setHillsConfirm(false);
  }, []);

  const handleFlattenGround = useCallback(() => {
    world.flattenGround();
  }, [world]);

  const handleScatterWalls = useCallback(() => {
    world.scatterWallsAroundTarget();
  }, [world]);

  const scatterHint =
    world instanceof CrowdScene
      ? 'Scatter has no effect in the crowd scene'
      : stats.hasTarget
        ? null
        : 'Place a target first: scatter puts walls around it';
  const status = world instanceof CrowdScene ? '' : statusText(stats, mode);

  return (
    <div className="flex h-screen w-screen bg-bg font-sans text-fg">
      <PathfinderCanvas
        world={world}
        scene={scene}
        onScene={handleScene}
        crowdBehaviour={crowdBehaviour}
        onCrowdBehaviour={handleCrowdBehaviour}
        mode={mode}
        onMode={handleMode}
        mazeActive={mazeActive}
        onToggleLabyrinth={handleToggleLabyrinth}
        onScatterWalls={handleScatterWalls}
        scatterHint={scatterHint}
        onReset={handleReset}
        showFlow={showFlow}
        onShowFlow={setShowFlow}
        showTraces={showTraces}
        onShowTraces={setShowTraces}
        showAnchors={showAnchors}
        onShowAnchors={setShowAnchors}
        view3d={view3d}
        onView3d={setView3d}
        onGenerateHills={handleGenerateHills}
        onFlattenGround={handleFlattenGround}
        status={status}
        onStats={setStats}
        onTargetPlaced={handleTargetPlaced}
        onShare={openShare}
        sceneImports={sceneImports}
      />
      <ShareDialog
        open={shareOpen}
        world={world}
        initialError={shareError}
        onImport={importScene}
        onClose={closeShare}
      />
      <ConfirmDialog
        open={mazeConfirm !== null}
        title="Generate maze?"
        confirmLabel="Remove obstacles"
        onConfirm={handleConfirmLabyrinth}
        onCancel={handleCancelLabyrinth}
      >
        The maze replaces all existing obstacles: <span className="text-fg">{mazeConfirm?.walls ?? 0}</span> walls and{' '}
        <span className="text-fg">{mazeConfirm?.moving ?? 0}</span> moving obstacles will be removed. The target and
        mobs are kept.
      </ConfirmDialog>
      <ConfirmDialog
        open={hillsConfirm}
        title="Generate hills?"
        confirmLabel="Replace heights"
        onConfirm={handleConfirmHills}
        onCancel={handleCancelHills}
      >
        New hills replace the current ground heights, including every cliff painted with the brush.
      </ConfirmDialog>
      {showWelcome && <WelcomeDialog onDone={handleWelcomeDone} />}
    </div>
  );
}

function statusText(stats: WorldStats, mode: Mode | null): string {
  if (!stats.hasTarget && (stats.mobs > 0 || mode === 'mob')) {
    return 'no target set';
  }
  if (stats.blocked > 0) {
    return `${stats.blocked} mob(s) without a path`;
  }
  return '';
}
