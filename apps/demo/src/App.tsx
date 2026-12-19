import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MazeConfirmDialog, type ReplacedObstacles } from './components/MazeConfirmDialog.js';
import { PathfinderCanvas } from './components/PathfinderCanvas.js';
import { ShareDialog } from './components/ShareDialog.js';
import type { Scene } from './components/SceneSwitch.js';
import { WelcomeDialog } from './components/WelcomeDialog.js';
import { errorMessage } from './errorMessage.js';
import { modeForScene, scatterHint, statusText } from './sceneUi.js';
import { isUnseen, markSeen, WELCOME_KEY } from './seen.js';
import type { Mode } from './theme.js';
import { CrowdScene } from './world/scene.js';
import { decodeShareHash, SHARE_HASH_PREFIX, type SharedScene } from './world/share.js';
import { World, type WorldStats } from './world/world.js';

const EMPTY_STATS: WorldStats = { mobs: 0, obstacles: 0, blocked: 0, hasTarget: false };

function useDeselectOnEscape(onMode: (mode: null) => void): void {
  useEffect(() => {
    const deselectOnEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) {
        onMode(null);
      }
    };
    window.addEventListener('keydown', deselectOnEscape);
    return () => window.removeEventListener('keydown', deselectOnEscape);
  }, [onMode]);
}

/** Loads the scene of a shared link once and removes it from the address bar. */
function useSharedLink(onImport: (shared: SharedScene) => void, onError: (message: string) => void): void {
  useEffect(() => {
    const { hash, pathname, search } = window.location;
    if (!hash.startsWith(SHARE_HASH_PREFIX)) {
      return;
    }
    window.history.replaceState(null, '', `${pathname}${search}`);
    decodeShareHash(hash).then(onImport, (cause: unknown) => onError(errorMessage(cause)));
  }, [onImport, onError]);
}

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
  const [crowdBehavior, setCrowdBehavior] = useState(false);
  const [mazeActive, setMazeActive] = useState(false);
  // Obstacles the labyrinth would remove, while its confirmation is open.
  const [mazeConfirm, setMazeConfirm] = useState<ReplacedObstacles | null>(null);
  const [stats, setStats] = useState<WorldStats>(EMPTY_STATS);
  const [showWelcome, setShowWelcome] = useState(() => isUnseen(WELCOME_KEY));
  const [shareOpen, setShareOpen] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [sceneImports, setSceneImports] = useState(0);

  const openShare = useCallback(() => {
    setShareError(null);
    setShareOpen(true);
  }, []);

  const handleCrowdBehavior = useCallback(
    (enabled: boolean) => {
      sandbox.setCrowdHandling(enabled);
      setCrowdBehavior(enabled);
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

  useDeselectOnEscape(handleMode);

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
      const offeredMode = modeForScene(mode, next);
      if (offeredMode !== mode) {
        setMode(offeredMode);
      }
    },
    [world, crowds, sandbox, mode],
  );

  const importScene = useCallback(
    (shared: SharedScene) => {
      const sharedScene = shared.scene === 'crowds' ? 'crowds' : 'sandbox';
      (sharedScene === 'crowds' ? crowds : sandbox).importScene(shared);
      setCrowdBehavior(sandbox.hasCrowdHandling());
      if (sharedScene !== scene) {
        handleScene(sharedScene);
      }
      setMazeActive(false);
      setStats(EMPTY_STATS);
      setSceneImports(count => count + 1);
    },
    [crowds, sandbox, scene, handleScene],
  );

  const showShareError = useCallback((message: string) => {
    setShareError(message);
    setShareOpen(true);
  }, []);
  useSharedLink(importScene, showShareError);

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

  const handleScatterWalls = useCallback(() => {
    world.scatterWallsAroundTarget();
  }, [world]);

  return (
    <div className="flex h-screen w-screen bg-bg font-sans text-fg">
      <PathfinderCanvas
        world={world}
        scene={scene}
        onScene={handleScene}
        crowdBehavior={crowdBehavior}
        onCrowdBehavior={handleCrowdBehavior}
        mode={mode}
        onMode={handleMode}
        mazeActive={mazeActive}
        onToggleLabyrinth={handleToggleLabyrinth}
        onScatterWalls={handleScatterWalls}
        scatterHint={scatterHint(scene, stats)}
        onReset={handleReset}
        showFlow={showFlow}
        onShowFlow={setShowFlow}
        showTraces={showTraces}
        onShowTraces={setShowTraces}
        showAnchors={showAnchors}
        onShowAnchors={setShowAnchors}
        status={statusText(scene, stats, mode)}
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
      <MazeConfirmDialog replaced={mazeConfirm} onConfirm={handleConfirmLabyrinth} onCancel={handleCancelLabyrinth} />
      {showWelcome && <WelcomeDialog onDone={handleWelcomeDone} />}
    </div>
  );
}
