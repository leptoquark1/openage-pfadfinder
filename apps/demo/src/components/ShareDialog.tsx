import { Share2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react';
import { copyToClipboard } from '../clipboard.js';
import { errorMessage } from '../errorMessage.js';
import { CrowdScene } from '../world/scene.js';
import { encodeShareHash, parseShareInput, type SharedScene } from '../world/share.js';
import type { World } from '../world/world.js';

interface ShareDialogProps {
  open: boolean;
  world: World;
  initialError: string | null;
  onImport: (shared: SharedScene) => void;
  onClose: () => void;
}

const buttonClass =
  'rounded-md border border-border-strong bg-bg px-3 py-1.5 text-fg transition-colors hover:border-mob disabled:pointer-events-none disabled:opacity-40';

interface ShareSectionProps {
  world: World;
  loadOpen: boolean;
  loadSectionId: string;
  onToggleLoad: () => void;
  onCopyLink: () => void;
  onCopyJson: () => void;
}

export function initialLoadOpen(customized: boolean, initialError: string | null): boolean {
  return !customized || initialError !== null;
}

interface DialogSyncParams {
  dialogRef: RefObject<HTMLDialogElement | null>;
  open: boolean;
  onOpen: (dialog: HTMLDialogElement) => void;
}

function useDialogSync({ dialogRef, open, onOpen }: DialogSyncParams) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      onOpen(dialog);
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [dialogRef, onOpen, open]);
}

function shareLink(world: World): Promise<string> {
  const { origin, pathname, search } = window.location;
  return encodeShareHash(world.exportScene()).then(hash => `${origin}${pathname}${search}${hash}`);
}

function shareJson(world: World): Promise<string> {
  return Promise.resolve(JSON.stringify(world.exportScene(), null, 2));
}

function describeScene(world: World): string {
  if (world instanceof CrowdScene) {
    return 'The Crowds scene: crowd settings, groups, walls, terrain and moving obstacles.';
  }
  const crowdBehavior = world.hasCrowdHandling() ? ' with crowd behavior' : '';
  return `The Sandbox${crowdBehavior}: walls, terrain, moving obstacles, the target and the mobs.`;
}

function ShareSection({ world, loadOpen, loadSectionId, onToggleLoad, onCopyLink, onCopyJson }: ShareSectionProps) {
  return (
    <>
      <p className="leading-relaxed">{describeScene(world)} A smaller screen clips what lies outside.</p>
      <div className="flex gap-2">
        <button type="button" className={buttonClass} onClick={onCopyLink}>
          Copy link
        </button>
        <button type="button" className={buttonClass} onClick={onCopyJson}>
          Copy JSON
        </button>
      </div>
      <button
        type="button"
        aria-expanded={loadOpen}
        aria-controls={loadSectionId}
        onClick={onToggleLoad}
        className="flex justify-between border-t border-border pt-2.5 text-left hover:text-fg"
      >
        Load a link or JSON
        <span>{loadOpen ? '−' : '+'}</span>
      </button>
    </>
  );
}

interface LoadInputProps {
  loadOpen: boolean;
  loadSectionId: string;
  input: string;
  onInputChange: (value: string) => void;
}

function LoadInput({ loadOpen, loadSectionId, input, onInputChange }: LoadInputProps) {
  if (!loadOpen) {
    return null;
  }
  return (
    <textarea
      id={loadSectionId}
      aria-label="Link or JSON"
      placeholder="Paste a link or JSON"
      rows={4}
      value={input}
      onChange={e => onInputChange(e.target.value)}
      className="resize-none rounded-md border border-border bg-bg p-2 text-fg placeholder:text-muted/60 scrollbar-subtle"
      spellCheck={false}
    />
  );
}

interface StatusMessageProps {
  error: string | null;
  message: string | null;
}

interface DialogFooterProps {
  loadOpen: boolean;
  input: string;
  onClose: () => void;
  onLoad: () => void;
}

function DialogFooter({ loadOpen, input, onClose, onLoad }: DialogFooterProps) {
  return (
    <div className="flex justify-end gap-2 pt-1">
      <button
        type="button"
        onClick={onClose}
        className="rounded-md border border-border px-3 py-1.5 text-muted transition-colors hover:text-fg"
      >
        Close
      </button>
      {loadOpen && (
        <button type="button" className={buttonClass} disabled={input.trim() === ''} onClick={onLoad}>
          Load
        </button>
      )}
    </div>
  );
}

function StatusMessage({ error, message }: StatusMessageProps) {
  const text = error ?? message;
  if (!text) {
    return null;
  }
  return (
    <p role="status" className={error ? 'text-obstacle' : 'text-mob'}>
      {text}
    </p>
  );
}

export function ShareDialog({ open, world, initialError, onImport, onClose }: ShareDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const loadSectionId = useId();
  const [customized, setCustomized] = useState(false);
  const [loadOpen, setLoadOpen] = useState(true);
  const [input, setInput] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleDialogOpen = useCallback(
    (dialog: HTMLDialogElement) => {
      const sceneCustomized = world.isCustomized();
      setCustomized(sceneCustomized);
      setLoadOpen(initialLoadOpen(sceneCustomized, initialError));
      setInput('');
      setMessage(null);
      setError(initialError);
      dialog.showModal();
    },
    [initialError, world],
  );

  useDialogSync({ dialogRef: ref, open, onOpen: handleDialogOpen });

  const copy = (text: Promise<string>, done: string) =>
    copyToClipboard(text).then(
      () => {
        setError(null);
        setMessage(done);
      },
      (cause: unknown) => {
        setMessage(null);
        setError(errorMessage(cause));
      },
    );

  const copyLink = () => void copy(shareLink(world), 'Link copied.');

  const copyJson = () => void copy(shareJson(world), 'JSON copied.');

  const load = async () => {
    try {
      onImport(await parseShareInput(input));
      onClose();
    } catch (cause) {
      setMessage(null);
      setError(errorMessage(cause));
    }
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click only; Escape is handled natively via onCancel
    <dialog
      ref={ref}
      onCancel={e => {
        e.preventDefault();
        onClose();
      }}
      onClick={e => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="m-auto w-96 rounded-lg border border-border-strong bg-panel p-0 font-mono text-xs text-muted backdrop:bg-bg/70 backdrop:backdrop-blur-sm"
    >
      <div className="flex flex-col gap-3 px-4 py-3.5">
        <div className="flex items-center gap-2 text-fg">
          <Share2 size={16} strokeWidth={1.75} className="text-mob" aria-hidden="true" />
          <span>{customized ? 'Share scene' : 'Load scene'}</span>
        </div>
        {customized ? (
          <ShareSection
            world={world}
            loadOpen={loadOpen}
            loadSectionId={loadSectionId}
            onToggleLoad={() => setLoadOpen(shown => !shown)}
            onCopyLink={copyLink}
            onCopyJson={copyJson}
          />
        ) : (
          <p className="leading-relaxed">Paste a shared link or JSON to load its scene.</p>
        )}
        <LoadInput loadOpen={loadOpen} loadSectionId={loadSectionId} input={input} onInputChange={setInput} />
        <StatusMessage error={error} message={message} />
        <DialogFooter loadOpen={loadOpen} input={input} onClose={onClose} onLoad={() => void load()} />
      </div>
    </dialog>
  );
}
