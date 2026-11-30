// @vitest-environment jsdom
import type * as sdkUI from '@octabyte-io/paperstack-plugin-sdk/ui';
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { loadPluginFile } from '@/components/plugins/plugin-ui-shared';

// The page's copy of the SDK's `/ui` entry, as a native plugin section (an official plugin's)
// finds it on the shared object once the page loads its UI file.

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(globalThis, '__paperstackPluginUI');
});

/** Stubs the page's clipboard with `writeText`; gives back the text it was given. */
function stubClipboard(writeText: (text: string) => Promise<void> = () => Promise.resolve()) {
  const copied: string[] = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (text: string) => {
        copied.push(text);
        return writeText(text);
      },
    },
  });
  return copied;
}

/** The `/ui` entry a native section's UI file reads, once the page has loaded one. */
async function uiEntry(): Promise<typeof sdkUI> {
  await loadPluginFile('data:text/javascript,export default 1');
  const shared = Reflect.get(globalThis, '__paperstackPluginUI') as Record<string, typeof sdkUI>;
  const entry = shared['@octabyte-io/paperstack-plugin-sdk/ui'];
  if (!entry) throw new Error('The page put no /ui entry on the shared object.');
  return entry;
}

describe('a native section’s copyText()', () => {
  it('writes exactly the given text to the clipboard and shows “Copied”', async () => {
    const copied = stubClipboard();
    const { copyText } = await uiEntry();

    await copyText('Starbucks\n4.20 €');

    expect(copied).toEqual(['Starbucks\n4.20 €']);
    expect((await screen.findByRole('status')).textContent).toBe('Copied');
  });

  it('shows “Couldn’t copy” when the browser refuses the clipboard', async () => {
    stubClipboard(() => Promise.reject(new DOMException('Not allowed', 'NotAllowedError')));
    const { copyText } = await uiEntry();

    await copyText('Starbucks');

    expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t copy');
  });
});
