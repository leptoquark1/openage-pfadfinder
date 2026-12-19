import { errorMessage } from './errorMessage.js';

function startWrite(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem === 'undefined') {
    return text.then(value => navigator.clipboard.writeText(value));
  }
  // Safari only honors a clipboard write started inside the user
  // gesture; a ClipboardItem carrying the pending promise keeps the
  // gesture alive while the text is still being encoded.
  const item = new ClipboardItem({
    'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })),
  });
  return navigator.clipboard.write([item]);
}

/** Copies a text that may still be encoding; rejects with a message for the user. */
export async function copyToClipboard(text: Promise<string>): Promise<void> {
  let encodingError: string | undefined;
  text.catch((cause: unknown) => {
    encodingError = errorMessage(cause);
  });
  try {
    await startWrite(text);
  } catch {
    throw new Error(encodingError ?? 'The browser denied access to the clipboard.');
  }
}
