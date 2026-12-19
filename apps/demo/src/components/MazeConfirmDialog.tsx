import { ConfirmDialog } from './ConfirmDialog.js';

export interface ReplacedObstacles {
  readonly walls: number;
  readonly moving: number;
}

interface MazeConfirmDialogProps {
  /** The obstacles the maze would remove; null keeps the dialog closed. */
  replaced: ReplacedObstacles | null;
  onConfirm: () => void;
  onCancel: () => void;
}

const NOTHING_REPLACED: ReplacedObstacles = { walls: 0, moving: 0 };

export function MazeConfirmDialog({ replaced, onConfirm, onCancel }: MazeConfirmDialogProps) {
  const { walls, moving } = replaced ?? NOTHING_REPLACED;
  return (
    <ConfirmDialog
      open={replaced !== null}
      title="Generate maze?"
      confirmLabel="Remove obstacles"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      The maze replaces all existing obstacles: <span className="text-fg">{walls}</span> walls and{' '}
      <span className="text-fg">{moving}</span> moving obstacles will be removed. The target and mobs are kept.
    </ConfirmDialog>
  );
}
