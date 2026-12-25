import { useCallback, useMemo, useState } from 'react';
import { MazeConfirmDialog } from './components/MazeConfirmDialog.js';
import { PathfinderCanvas } from './components/PathfinderCanvas.js';
import { ShareDialog } from './components/ShareDialog.js';
import type { SceneKind } from './components/SceneSwitch.js';
import { WelcomeDialog } from './components/WelcomeDialog.js';
import { useDeselectOnEscape, useLabyrinth, useSceneAndMode, useShareDialog } from './appState.js';
import { modeForScene, scatterHint, statusText } from './sceneUi.js';
import { isUnseen, markSeen, WELCOME_KEY } from './seen.js';
import { SandboxScene } from './world/sandbox-scene.js';
import { CrowdScene } from './world/scene.js';
import type { SharedScene } from './world/share.js';
import type { WorldStats } from './world/world.js';

const EMPTY_STATS: WorldStats = { mobs: 0, obstacles: 0, blocked: 0, hasTarget: false };

export function App() {
  const sandbox = useMemo(() => {
    const scene = new SandboxScene();
    scene.world.setCrowdHandling(false);
    return scene;
  }, []);
  const crowds = useMemo(() => new CrowdScene(), []);
  const { scene, setSceneKind, mode, setMode, handleMode, handleTargetPlaced } = useSceneAndMode(sandbox, crowds);
  const { world } = scene;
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
      sandbox.world.setCrowdHandling(enabled);
      setCrowdBehavior(enabled);
    },
    [sandbox],
  );

  useDeselectOnEscape(handleMode);

  const handleScene = useCallback(
    (next: SceneKind) => {
      world.cancelPatrolAnchor();
      setSceneKind(next);
      setMazeActive((next === 'crowds' ? crowds : sandbox).world.hasLabyrinth());
      setStats(EMPTY_STATS);
      const offeredMode = modeForScene(mode, next);
      if (offeredMode !== mode) {
        setMode(offeredMode);
      }
    },
    [world, crowds, sandbox, mode, setSceneKind, setMazeActive, setMode],
  );

  const importScene = useCallback(
    (shared: SharedScene) => {
      const sharedScene = shared.scene === 'crowds' ? 'crowds' : 'sandbox';
      (sharedScene === 'crowds' ? crowds : sandbox).importScene(shared);
      setCrowdBehavior(sandbox.world.hasCrowdHandling());
      if (sharedScene !== scene.kind) {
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
    scene.reset();
    setMazeActive(false);
    setStats(EMPTY_STATS);
    if (scene.kind === 'sandbox') {
      setMode('target');
    }
  }, [scene, setMazeActive, setMode]);

  const handleScatterWalls = useCallback(() => {
    world.scatterWallsAroundTarget();
  }, [world]);

  return (
    <div className="flex h-screen w-screen bg-bg font-sans text-fg">
      <PathfinderCanvas
        scene={scene}
        onScene={handleScene}
        crowdBehavior={crowdBehavior}
        onCrowdBehavior={handleCrowdBehavior}
        mode={mode}
        onMode={handleMode}
        mazeActive={mazeActive}
        onToggleLabyrinth={handleToggleLabyrinth}
        onScatterWalls={handleScatterWalls}
        scatterHint={scatterHint(scene.kind, stats)}
        onReset={handleReset}
        showFlow={showFlow}
        onShowFlow={setShowFlow}
        showTraces={showTraces}
        onShowTraces={setShowTraces}
        showAnchors={showAnchors}
        onShowAnchors={setShowAnchors}
        status={statusText(scene.kind, stats, mode)}
        onStats={setStats}
        onTargetPlaced={handleTargetPlaced}
        onShare={openShare}
        sceneImports={sceneImports}
      />
      <ShareDialog
        open={shareOpen}
        scene={scene}
        initialError={shareError}
        onImport={importScene}
        onClose={closeShare}
      />
      <MazeConfirmDialog replaced={mazeConfirm} onConfirm={handleConfirmLabyrinth} onCancel={handleCancelLabyrinth} />
      {showWelcome && <WelcomeDialog onDone={handleWelcomeDone} />}
    </div>
  );
}
