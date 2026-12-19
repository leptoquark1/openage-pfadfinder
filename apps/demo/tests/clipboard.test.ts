import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyToClipboard } from '../src/clipboard.js';

const DENIED = 'The browser denied access to the clipboard.';

class FakeClipboardItem {
  constructor(readonly data: Record<string, Promise<Blob>>) {}
}

const writeItemText = vi.fn(async ([item]: FakeClipboardItem[]) => (await item!.data['text/plain']!).text());

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('copyToClipboard with ClipboardItem', () => {
  it('starts the write before the text is ready', async () => {
    vi.stubGlobal('ClipboardItem', FakeClipboardItem);
    vi.stubGlobal('navigator', { clipboard: { write: writeItemText } });
    let resolve: (text: string) => void = () => {};
    const copied = copyToClipboard(new Promise<string>(done => (resolve = done)));
    expect(writeItemText).toHaveBeenCalledOnce();
    resolve('scene');
    await copied;
    await expect(writeItemText.mock.results[0]!.value).resolves.toBe('scene');
  });

  it('reports why the text could not be encoded', async () => {
    vi.stubGlobal('ClipboardItem', FakeClipboardItem);
    vi.stubGlobal('navigator', { clipboard: { write: writeItemText } });
    await expect(copyToClipboard(Promise.reject(new Error('too long')))).rejects.toThrow('too long');
  });

  it('reports a write that throws right away as denied', async () => {
    vi.stubGlobal('ClipboardItem', FakeClipboardItem);
    vi.stubGlobal('navigator', {});
    await expect(copyToClipboard(Promise.resolve('scene'))).rejects.toThrow(DENIED);
  });
});

describe('copyToClipboard without ClipboardItem', () => {
  it('writes the text once it is ready', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('ClipboardItem', undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await copyToClipboard(Promise.resolve('scene'));
    expect(writeText).toHaveBeenCalledWith('scene');
  });

  it('reports a refused write as denied', async () => {
    vi.stubGlobal('ClipboardItem', undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('NotAllowedError')) } });
    await expect(copyToClipboard(Promise.resolve('scene'))).rejects.toThrow(DENIED);
  });
});
