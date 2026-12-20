import { useCallback, useMemo, useState } from 'react';
import { MazeConfirmDialog } from './components/MazeConfirmDialog.js';
import { PathfinderCanvas } from './components/PathfinderCanvas.js';
import { ShareDialog } from './components/ShareDialog.js';
import type { Scene } from './components/SceneSwitch.js';
import { WelcomeDialog } from './components/WelcomeDialog.js';
import { useDeselectOnEscape, useLabyrinth, useSceneAndMode, useShareDialog } from './appState.js';
import { modeForScene, scatterHint, statusText } from './sceneUi.js';
import { isUnseen, markSeen, WELCOME_KEY } from './seen.js';
import { CrowdScene } from './world/scene.js';
import type { SharedScene } from './world/share.js';
import { World, type WorldStats } from './world/world.js';

const EMPTY_STATS: WorldStats = { mobs: 0, obstacles: 0, blocked: 0, hasTarget: false };

export function App() {
  const sandbox = useMemo(() => {
    const world = new World();
    world.setCrowdHandling(false);
    return world;
  }, []);
  const crowds = useMemo(() => new CrowdScene(), []);
  const { scene, setScene, world, mode, setMode, handleMode, handleTargetPlaced } = useSceneAndMode(sandbox, crowds);
  const [showFlow, setShowFlow] = useState(true);
  const [showTraces, setShowTraces] = useState(true);
  const [showAnchors, setShowAnchors] = useState(false);
  const [crowdBehavior, setCrowdBehavior] = useState(false);
  const {
    mazeActive,
    setMazeActive,
    mazeConfirm,
    handleToggleLabyrinth,
    handleConfirmLabyrinth,
    handleCancelLabyrinth,
  } = useLabyrinth(world);
  const [stats, setStats] = useState<WorldStats>(EMPTY_STATS);
  const [showWelcome, setShowWelcome] = useState(() => isUnseen(WELCOME_KEY));
  const [sceneImports, setSceneImports] = useState(0);

  const handleCrowdBehavior = useCallback(
    (enabled: boolean) => {
      sandbox.setCrowdHandling(enabled);
      setCrowdBehavior(enabled);
    },
    [sandbox],
  );

  useDeselectOnEscape(handleMode);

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
    [world, crowds, sandbox, mode, setScene, setMazeActive, setMode],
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
    [crowds, sandbox, scene, handleScene, setMazeActive],
  );

  const { shareOpen, shareError, openShare, closeShare } = useShareDialog(importScene);

  const handleWelcomeDone = useCallback(() => {
    markSeen(WELCOME_KEY);
    setShowWelcome(false);
  }, []);

  const handleReset = useCallback(() => {
    world.reset();
    setMazeActive(false);
    setStats(EMPTY_STATS);
    if (scene === 'sandbox') {
      setMode('target');
    }
  }, [world, scene, setMazeActive, setMode]);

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
