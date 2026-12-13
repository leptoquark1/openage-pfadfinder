import { Share2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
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

export function ShareDialog({ open, world, initialError, onImport, onClose }: ShareDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const loadSectionId = useId();
  const [customized, setCustomized] = useState(false);
  const [loadOpen, setLoadOpen] = useState(true);
  const [input, setInput] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      const sceneCustomized = world.isCustomized();
      setCustomized(sceneCustomized);
      setLoadOpen(!sceneCustomized || initialError !== null);
      setInput('');
      setMessage(null);
      setError(initialError);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, initialError, world]);

  const copy = (text: Promise<string>, done: string) => {
    let encodingError: string | null = null;
    const succeed = () => {
      setError(null);
      setMessage(done);
    };
    const fail = () => {
      setMessage(null);
      setError(encodingError ?? 'The browser denied access to the clipboard.');
    };
    text.catch((cause: unknown) => {
      encodingError = cause instanceof Error ? cause.message : String(cause);
    });
    try {
      if (typeof ClipboardItem === 'undefined') {
        text.then(value => navigator.clipboard.writeText(value)).then(succeed, fail);
        return;
      }
      // Safari only honors a clipboard write started inside the user
      // gesture; a ClipboardItem carrying the pending promise keeps the
      // gesture alive while the text is still being encoded.
      const item = new ClipboardItem({
        'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })),
      });
      navigator.clipboard.write([item]).then(succeed, fail);
    } catch {
      fail();
    }
  };

  const copyLink = () => {
    const { origin, pathname, search } = window.location;
    void copy(
      encodeShareHash(world.exportScene()).then(hash => `${origin}${pathname}${search}${hash}`),
      'Link copied.',
    );
  };

  const copyJson = () => void copy(Promise.resolve(JSON.stringify(world.exportScene(), null, 2)), 'JSON copied.');

  const load = async () => {
    try {
      onImport(await parseShareInput(input));
      onClose();
    } catch (cause) {
      setMessage(null);
      setError(cause instanceof Error ? cause.message : String(cause));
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
          <>
            <p className="leading-relaxed">
              {world instanceof CrowdScene
                ? 'The Crowds scene: crowd settings, groups, walls, terrain and moving obstacles.'
                : `The Sandbox${world.hasCrowdHandling() ? ' with crowd behavior' : ''}: walls, terrain, moving obstacles, the target and the mobs.`}{' '}
              A smaller screen clips what lies outside.
            </p>
            <div className="flex gap-2">
              <button type="button" className={buttonClass} onClick={copyLink}>
                Copy link
              </button>
              <button type="button" className={buttonClass} onClick={copyJson}>
                Copy JSON
              </button>
            </div>
            <button
              type="button"
              aria-expanded={loadOpen}
              aria-controls={loadSectionId}
              onClick={() => setLoadOpen(shown => !shown)}
              className="flex justify-between border-t border-border pt-2.5 text-left hover:text-fg"
            >
              Load a link or JSON
              <span>{loadOpen ? '−' : '+'}</span>
            </button>
          </>
        ) : (
          <p className="leading-relaxed">Paste a shared link or JSON to load its scene.</p>
        )}
        {loadOpen && (
          <textarea
            id={loadSectionId}
            aria-label="Link or JSON"
            placeholder="Paste a link or JSON"
            rows={4}
            value={input}
            onChange={e => setInput(e.target.value)}
            className="resize-none rounded-md border border-border bg-bg p-2 text-fg placeholder:text-muted/60 scrollbar-subtle"
            spellCheck={false}
          />
        )}
        {(error ?? message) && (
          <p role="status" className={error ? 'text-obstacle' : 'text-mob'}>
            {error ?? message}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border px-3 py-1.5 text-muted transition-colors hover:text-fg"
          >
            Close
          </button>
          {loadOpen && (
            <button type="button" className={buttonClass} disabled={input.trim() === ''} onClick={() => void load()}>
              Load
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
