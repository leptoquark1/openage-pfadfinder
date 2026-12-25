import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { initialLoadOpen, ShareDialog } from '../src/components/ShareDialog.js';
import type { Scene } from '../src/world/scene.js';

const fakeScene = {
  isCustomized: () => false,
  world: { hasCrowdHandling: () => false },
  exportScene: () => {
    throw new Error('not reached in the initial render');
  },
} as unknown as Scene;

function renderDialog(overrides: Partial<Parameters<typeof ShareDialog>[0]> = {}): string {
  return renderToString(
    createElement(ShareDialog, {
      open: false,
      scene: fakeScene,
      initialError: null,
      onImport: vi.fn(),
      onClose: vi.fn(),
      ...overrides,
    }),
  );
}

describe('initialLoadOpen', () => {
  it.each([
    [false, null, true],
    [false, 'damaged link', true],
    [true, null, false],
    [true, 'damaged link', true],
  ] as const)('customized=%s, initialError=%s -> %s', (customized, initialError, expected) => {
    expect(initialLoadOpen(customized, initialError)).toBe(expected);
  });
});

describe('ShareDialog initial render', () => {
  it('shows the load prompt with an open, disabled load form', () => {
    const markup = renderDialog();
    expect(markup).toContain('Load scene');
    expect(markup).toContain('Paste a shared link or JSON to load its scene.');
    expect(markup).toContain('aria-label="Link or JSON"');
    expect(markup).toContain('placeholder="Paste a link or JSON"');
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Load<\/button>/);
    expect(markup).toContain('>Close</button>');
  });

  it('hides the share section and any status until the scene is customized', () => {
    const markup = renderDialog();
    expect(markup).not.toContain('Copy link');
    expect(markup).not.toContain('Copy JSON');
    expect(markup).not.toContain('Share scene');
    expect(markup).not.toContain('role="status"');
  });
});
