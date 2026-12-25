import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReplacedObstacles } from './components/MazeConfirmDialog.js';
import type { SceneKind } from './components/SceneSwitch.js';
import { errorMessage } from './errorMessage.js';
import type { Mode } from './theme.js';
import type { SandboxScene } from './world/sandbox-scene.js';
import type { CrowdScene } from './world/scene.js';
import { decodeShareHash, SHARE_HASH_PREFIX, type SharedScene } from './world/share.js';
import type { World } from './world/world.js';

export function useDeselectOnEscape(onMode: (mode: null) => void): void {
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

export function useSharedLink(onImport: (shared: SharedScene) => void, onError: (message: string) => void): void {
  useEffect(() => {
    const { hash, pathname, search } = window.location;
    if (!hash.startsWith(SHARE_HASH_PREFIX)) {
      return;
    }
    window.history.replaceState(null, '', `${pathname}${search}`);
    decodeShareHash(hash).then(onImport, (cause: unknown) => onError(errorMessage(cause)));
  }, [onImport, onError]);
}

export function useSceneAndMode(sandbox: SandboxScene, crowds: CrowdScene) {
  const [sceneKind, setSceneKind] = useState<SceneKind>('sandbox');
  const scene = sceneKind === 'crowds' ? crowds : sandbox;
  const [mode, setMode] = useState<Mode | null>('target');
  const lastDrawMode = useRef<Exclude<Mode, 'target'>>('mob');

  const handleMode = useCallback(
    (next: Mode | null) => {
      const selected = next === mode ? null : next;
      if (mode === 'patrolObstacle' && selected !== 'patrolObstacle') {
        scene.world.cancelPatrolAnchor();
      }
      if (selected && selected !== 'target') {
        lastDrawMode.current = selected;
      }
      setMode(selected);
    },
    [mode, scene],
  );

  const handleTargetPlaced = useCallback(() => {
    if (scene.kind === 'sandbox') {
      setMode(lastDrawMode.current);
    }
  }, [scene]);

  return { scene, setSceneKind, mode, setMode, handleMode, handleTargetPlaced };
}

export function useLabyrinth(world: World) {
  const [mazeActive, setMazeActive] = useState(false);
  const [mazeConfirm, setMazeConfirm] = useState<ReplacedObstacles | null>(null);

  const generateLabyrinth = useCallback(() => {
    world.generateLabyrinth();
    setMazeActive(world.hasLabyrinth());
  }, [world]);

  const handleToggleLabyrinth = useCallback(() => {
    if (world.hasLabyrinth()) {
      world.removeLabyrinth();
      setMazeActive(false);
      return;
    }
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

  return {
    mazeActive,
    setMazeActive,
    mazeConfirm,
    handleToggleLabyrinth,
    handleConfirmLabyrinth,
    handleCancelLabyrinth,
  };
}

export function useShareDialog(onImport: (shared: SharedScene) => void) {
  const [shareOpen, setShareOpen] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const openShare = useCallback(() => {
    setShareError(null);
    setShareOpen(true);
  }, []);

  const closeShare = useCallback(() => setShareOpen(false), []);

  const showShareError = useCallback((message: string) => {
    setShareError(message);
    setShareOpen(true);
  }, []);

  useSharedLink(onImport, showShareError);

  return { shareOpen, shareError, openShare, closeShare, showShareError };
}
