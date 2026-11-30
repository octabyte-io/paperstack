// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SandboxedSection } from '@/components/plugins/sandboxed-section';
import type { PluginUI } from '@/plugin-ui';
import { fakeFrame, hashOf } from '@/testing/fake-frame';
import { fakeScreenWidth } from '@/testing/screen-width';
import { frameAddress, invoice, omar, wordCountUI } from '@/testing/word-count';

// A sandboxed section whose frame is slow, frozen or crashed (ADR 0105, ADR 0106): each shows in
// its own box at the section's last height, while a section beside it carries on untouched.

const wordCount = wordCountUI();
const newAddress = '/api/v1/plugins/word-count/ui/9b8e7d/frame';

/** Character count, another sandboxed plugin, beside Word count. */
const charCount = wordCountUI({
  name: 'char-count',
  displayName: 'Character count',
  frame: '/api/v1/plugins/char-count/ui/11aa22/frame',
  sections: [{ key: 'count', title: 'Character count', call: null, kind: 'read' }],
});

/** The addresses fetched to check a frame page, and what each answers. */
let fetched: string[] = [];
let answers: (address: string) => number = () => 200;
/** What `plugin-ui` read again gives Word count's address; how many times it was read. */
let reread: () => void = () => undefined;
let rereads = 0;

/** The real clock's setTimeout, taken before any test fakes it. */
const realSetTimeout = globalThis.setTimeout;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fetched = [];
  answers = () => 200;
  reread = () => undefined;
  rereads = 0;
  fakeScreenWidth(false);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  vi.stubGlobal('fetch', (address: string) => {
    fetched.push(address);
    return Promise.resolve(new Response('', { status: answers(address) }));
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Draws `plugin`'s section in its frame at `frame`. */
const sectionOf = (plugin: PluginUI, frame: string) => (
  <SandboxedSection
    key={plugin.name}
    plugin={plugin}
    frame={frame}
    section={{ key: 'count', title: plugin.displayName }}
    document={invoice}
    person={omar}
    onRefresh={() => undefined}
    onTurnedOff={() => undefined}
    onStale={() => {
      rereads += 1;
      reread();
      return Promise.resolve();
    }}
  />
);

/** Word count's section, and Character count's beside it; `move` gives Word count a new address. */
function showSections() {
  const drawn = (address: string) => (
    <>
      {sectionOf(wordCount, address)}
      {sectionOf(charCount, charCount.frame ?? '')}
    </>
  );
  const shown = render(drawn(frameAddress));
  return {
    move: (address: string) => {
      shown.rerender(drawn(address));
    },
  };
}

const theFrame = (title = 'Word count') => screen.queryByTitle<HTMLIFrameElement>(title);
const codeOf = (title?: string) => {
  const frame = theFrame(title);
  return frame ? hashOf(frame).get('code') : undefined;
};

/**
 * Moves the clock on `ms`, a quarter second at a time, letting the frames' answers come over their
 * ports between steps and what waits on them settle.
 */
async function wait(ms: number) {
  for (let left = ms; ; left -= 250) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(250, Math.max(left, 0)));
      await new Promise((resolve) => realSetTimeout(resolve, 2));
    });
    if (left <= 250) return;
  }
}

/** Readies the frame titled `title` and draws it `height` px tall. */
async function drawFrame(title = 'Word count', height = 200) {
  const frame = theFrame(title);
  if (!frame) throw new Error(`No frame titled ${title}.`);
  const fake = fakeFrame(frame);
  fake.ready();
  await fake.send({ type: 'resize', height });
  act(() => {
    vi.advanceTimersToNextFrame();
  });
  return fake;
}

const loading = () => screen.queryAllByLabelText('Loading');
const card = () => screen.queryByText('Word count stopped working.');

describe('a frame that is slow to load', () => {
  it('shows the skeleton, then “Still loading…” at 1.5 s, starts again quietly at 10 s, then shows the stopped-working card', async () => {
    showSections();
    const first = codeOf();

    expect(loading()).toHaveLength(2);
    expect(screen.queryByText('Still loading…')).toBeNull();
    await wait(1_500);
    expect(screen.getAllByText('Still loading…')).toHaveLength(2);
    await drawFrame('Character count');

    await wait(8_500);
    expect(card()).toBeNull();
    expect(codeOf()).not.toBe(first);
    expect(theFrame()?.getAttribute('src')?.startsWith(`${frameAddress}#`)).toBe(true);
    expect(screen.getByLabelText('Loading')).toBeDefined();

    await wait(10_000);
    expect(card()).not.toBeNull();
    expect(screen.getByText('The rest of this document is fine.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDefined();
    expect(screen.getByText('What happened')).toBeDefined();
    expect(screen.getAllByText('It didn’t finish loading within 10 seconds.')).toHaveLength(2);
    expect(theFrame()).toBeNull();
  });
});

describe('a frame that stops answering', () => {
  it('greys out with Wait and Reload after 3 s without an answer to its pings', async () => {
    showSections();
    await drawFrame('Character count');
    const frame = await drawFrame();
    const code = codeOf();

    await wait(5_000);
    expect(screen.queryByText('Word count isn’t responding')).toBeNull();
    frame.health.answering = false;
    await wait(4_000);
    expect(screen.getByText('Word count isn’t responding')).toBeDefined();
    expect(frame.health.pings).toBeGreaterThanOrEqual(8);
    expect(theFrame()?.className).toContain('grayscale');

    await act(async () => {
      screen.getByRole('button', { name: 'Wait' }).click();
      await Promise.resolve();
    });
    expect(screen.queryByText('Word count isn’t responding')).toBeNull();
    expect(codeOf()).toBe(code);
    await wait(4_000);
    expect(screen.getByText('Word count isn’t responding')).toBeDefined();

    frame.health.answering = true;
    await wait(1_000);
    expect(screen.queryByText('Word count isn’t responding')).toBeNull();
    frame.health.answering = false;
    await wait(4_000);
    await act(async () => {
      screen.getByRole('button', { name: 'Reload' }).click();
      await Promise.resolve();
    });
    await wait(0);
    expect(codeOf()).not.toBe(code);
    expect(loading()).toHaveLength(1);
    expect(fetched).toEqual([frameAddress]);
  });
});

describe('a frame that crashes', () => {
  it('starts again once quietly, shows the card on its second crash, and never starts a third time', async () => {
    showSections();
    await drawFrame('Character count');
    const first = await drawFrame();
    const code = codeOf();

    await first.send({ type: 'crashed', message: 'No words here' });
    await wait(0);
    expect(card()).toBeNull();
    expect(codeOf()).not.toBe(code);
    const second = await drawFrame();
    await second.send({ type: 'crashed', message: 'No words again' });

    expect(card()).not.toBeNull();
    expect(screen.getByText(/No words here/u)).toBeDefined();
    expect(screen.getByText(/No words again/u)).toBeDefined();
    await wait(30_000);
    expect(theFrame()).toBeNull();
    expect(fetched).toEqual([frameAddress]);
  });

  it('keeps the section’s last height in every state, leaving the section beside it untouched', async () => {
    showSections();
    expect(loading()[0]?.style.minHeight).toBe('96px');
    const beside = await drawFrame('Character count', 150);
    const besideCode = codeOf('Character count');
    const frame = await drawFrame('Word count', 200);

    frame.health.answering = false;
    await wait(4_000);
    expect(theFrame()?.style.height).toBe('200px');
    expect(screen.getByText('Word count isn’t responding')).toBeDefined();
    await frame.send({ type: 'crashed', message: 'Stuck' });
    await wait(0);
    expect(loading()[0]?.style.minHeight).toBe('200px');
    const again = await drawFrame('Word count', 300);
    await again.send({ type: 'crashed', message: 'Stuck again' });
    expect(card()?.closest('[style]')?.getAttribute('style')).toContain('min-height: 300px');

    beside.health.answering = true;
    expect(codeOf('Character count')).toBe(besideCode);
    expect(theFrame('Character count')?.style.height).toBe('150px');
    expect(screen.queryByText('Character count stopped working.')).toBeNull();
    expect(screen.queryByText('Character count isn’t responding')).toBeNull();
  });
});

describe('a frame whose plugin was updated', () => {
  it('loads only that frame at its new address in place when a re-read gives one', async () => {
    const shown = showSections();
    await drawFrame();
    await drawFrame('Character count');
    const besideCode = codeOf('Character count');

    shown.move(newAddress);

    expect(theFrame()?.getAttribute('src')?.startsWith(`${newAddress}#`)).toBe(true);
    expect(loading()).toHaveLength(1);
    expect(codeOf('Character count')).toBe(besideCode);
    expect(fetched).toEqual([]);
  });

  it('starts again at the newest address, reading plugin-ui once more when the old one answers 404', async () => {
    const shown = showSections();
    answers = (address) => (address === frameAddress ? 404 : 200);
    reread = () => {
      shown.move(newAddress);
    };
    const frame = await drawFrame();

    await frame.send({ type: 'crashed', message: 'Old screen' });
    await wait(0);

    expect(fetched).toEqual([frameAddress]);
    expect(rereads).toBe(1);
    expect(theFrame()?.getAttribute('src')?.startsWith(`${newAddress}#`)).toBe(true);
    expect(card()).toBeNull();
  });

  it('shows the card when the address still answers 404 after reading plugin-ui once more', async () => {
    showSections();
    answers = () => 404;
    const frame = await drawFrame();

    await frame.send({ type: 'crashed', message: 'Old screen' });
    await wait(0);

    expect(rereads).toBe(1);
    expect(card()).not.toBeNull();
    expect(theFrame()).toBeNull();
  });
});
