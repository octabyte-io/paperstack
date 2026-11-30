// @vitest-environment jsdom
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sharedModules, sharedObjectName } from '@octabyte-io/paperstack-plugin-dev/ui-build';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The frame starter code (ADR 0105) runs first in a plugin's frame page: it brings the frame its
// own React and the SDK's `/ui` entry, so the plugin's UI file finds them on the shared object
// exactly as it does in our page, and stands ready for the bridge.

const starter = await readFile(join(import.meta.dirname, '../dist/starter.js'), 'utf8');

/** Runs the built starter code in this page, as the frame page's first script. */
const runStarter = () => {
  // The script is the starter as the frame page carries it, never anything a test makes up.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  (new Function(starter) as () => void)();
};

/** The window listeners each run of the starter code added, taken away after each test. */
const listening: [string, EventListenerOrEventListenerObject][] = [];

beforeEach(() => {
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
    listening.push([type, listener]);
    add(type, listener, options);
  });
  window.history.replaceState(null, '', '/frame#section=count&code=c0ffee');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
});

afterEach(async () => {
  // The bridge starts just after the starter code runs: let it, then take its listeners away.
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (const [type, listener] of listening.splice(0)) window.removeEventListener(type, listener);
  Reflect.deleteProperty(globalThis, sharedObjectName);
  Reflect.deleteProperty(globalThis, '__paperstackFrame');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.className = '';
  document.documentElement.style.colorScheme = '';
});

describe('the frame starter code', () => {
  it('fills the shared object with its own React, JSX runtime and the SDK’s /ui entry', async () => {
    runStarter();

    const shared = Reflect.get(globalThis, sharedObjectName) as Record<string, object>;
    expect(Object.keys(shared).sort()).toEqual([...sharedModules].sort());
    const sdkUI = await import('@octabyte-io/paperstack-plugin-sdk/ui');
    expect(Object.keys(shared['@octabyte-io/paperstack-plugin-sdk/ui'] ?? {}).sort()).toEqual(
      Object.keys(sdkUI).sort(),
    );
    expect(shared.react).toHaveProperty('useState');
    expect(shared['react/jsx-runtime']).toHaveProperty('jsx');
  });

  it('brings React 19, the line plugin sections get for all of 1.x, whatever React our page runs', () => {
    runStarter();

    const shared = Reflect.get(globalThis, sharedObjectName) as Record<
      string,
      { version?: string }
    >;
    expect(shared.react?.version).toMatch(/^19\./u);
  });

  it('is built with one React and one React DOM, both 19', async () => {
    // esbuild's metafile of the starter: every file it inlined, by its path in pnpm's store.
    const { inputs } = JSON.parse(
      await readFile(join(import.meta.dirname, '../metafiles/starter.json'), 'utf8'),
    ) as { inputs: Record<string, unknown> };
    const copies = new Set(
      Object.keys(inputs).flatMap(
        (path) => /\/\.pnpm\/(react(?:-dom)?@[^_/]+)/u.exec(path)?.[1] ?? [],
      ),
    );

    expect([...copies].sort()).toEqual([
      expect.stringMatching(/^react-dom@19\./u),
      expect.stringMatching(/^react@19\./u),
    ]);
  });

  it('stands ready with bridge version 1 and keeps what the UI file’s defineUI is given', () => {
    runStarter();

    const shared = Reflect.get(globalThis, sharedObjectName) as Record<
      string,
      { defineUI: <U>(ui: U) => U }
    >;
    const ui = { sections: {} };
    expect(shared['@octabyte-io/paperstack-plugin-sdk/ui']?.defineUI(ui)).toBe(ui);
    expect(Reflect.get(globalThis, '__paperstackFrame')).toMatchObject({ bridgeVersion: 1, ui });
  });
});

/** The SDK's `defineUI`, as the starter code put it on the shared object. */
const defineUI = (ui: unknown) => {
  const shared = Reflect.get(globalThis, sharedObjectName) as Record<
    string,
    { defineUI: (ui: unknown) => unknown }
  >;
  shared['@octabyte-io/paperstack-plugin-sdk/ui']?.defineUI(ui);
};

/** What the section `count` was last drawn with. */
let drawnWith: Record<string, unknown> | undefined;

/** A UI file's section that says what it was given. */
function Count(props: Record<string, unknown>) {
  drawnWith = props;
  const {
    person,
    can,
    document: shown,
  } = props as {
    person: { name: string; language: string };
    can: (action: string) => boolean;
    document: { title: string };
  };
  const text = `${shown.title} for ${person.name} in ${person.language}${can('documents.edit') ? ', may edit' : ''}`;
  // The frame's own React, as a UI file reads it.
  const shared = Reflect.get(globalThis, sharedObjectName) as { react: typeof import('react') };
  return shared.react.createElement('p', null, text);
}

/** The props our page sends, as plain data. */
const props = {
  document: { id: 'd1', title: 'Invoice', extension: 'pdf', folderId: null, tagIds: [] },
  person: { id: 'u7', name: 'Omar Ali', role: 'viewer', language: 'de-DE' },
  plugin: { name: 'word-count', version: '1.2.0' },
  can: ['documents.view'],
};

/**
 * Runs the starter code and a UI file with the section `count`, playing our page: what the frame
 * said to its parent, and a way to hand it a port as `source`.
 */
async function startFrame(section: (props: Record<string, unknown>) => unknown = Count) {
  drawnWith = undefined;
  const said: unknown[] = [];
  vi.spyOn(window.parent, 'postMessage').mockImplementation((message: unknown) => {
    said.push(message);
  });
  runStarter();
  defineUI({ sections: { count: section } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const channel = new MessageChannel();
  const heard: unknown[] = [];
  channel.port1.onmessage = ({ data }: MessageEvent) => heard.push(data);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  return {
    said,
    heard,
    /** Hands the frame its port, as a message from `source` (its parent by default). */
    async handPort(source: Window = window.parent) {
      const event = new MessageEvent('message', { data: { type: 'port' }, source });
      Object.defineProperty(event, 'ports', { value: [channel.port2] });
      window.dispatchEvent(event);
      await settle();
    },
    /** Sends `data` over the port, as our page. */
    async send(data: unknown) {
      channel.port1.postMessage(data);
      await settle();
    },
  };
}

describe('the frame’s half of the bridge', () => {
  it('says “ready” to its parent with its one-time code and bridge version 1', async () => {
    const frame = await startFrame();

    expect(frame.said).toEqual([{ type: 'ready', code: 'c0ffee', bridgeVersion: 1 }]);
  });

  it('draws its section with the props our page sends, can() answering from the actions', async () => {
    const frame = await startFrame();
    await frame.handPort();

    await frame.send({ type: 'theme', theme: 'light' });
    await frame.send({ type: 'props', props });

    expect(document.body.textContent).toBe('Invoice for Omar Ali in de-DE');
    expect(drawnWith).toMatchObject({
      document: props.document,
      person: props.person,
      plugin: props.plugin,
    });
    await frame.send({
      type: 'props',
      props: {
        ...props,
        document: { ...props.document, title: 'Receipt' },
        can: ['documents.edit'],
      },
    });
    expect(document.body.textContent).toBe('Receipt for Omar Ali in de-DE, may edit');
  });

  it('draws a tab the UI file gives defineUI under its key, as it draws a section', async () => {
    const frame = await startFrame();
    defineUI({ sections: {}, tabs: { count: Count } });
    await frame.handPort();

    await frame.send({ type: 'props', props });

    expect(document.body.textContent).toBe('Invoice for Omar Ali in de-DE');
  });

  it('draws a settings section the UI file gives defineUI under its key, given no document', async () => {
    const frame = await startFrame();
    defineUI({
      sections: {},
      settingsSections: {
        count: (given: Record<string, unknown>) => {
          drawnWith = given;
          return `Rules for ${(given.person as { name: string }).name}`;
        },
      },
    });
    await frame.handPort();
    const settingsProps = { person: props.person, plugin: props.plugin, can: props.can };

    await frame.send({ type: 'props', props: settingsProps });

    expect(document.body.textContent).toBe('Rules for Omar Ali');
    expect(drawnWith).not.toHaveProperty('document');
    expect(drawnWith).toMatchObject({ person: props.person, plugin: props.plugin });
  });

  it('tells our page its height once drawn', async () => {
    const frame = await startFrame();
    await frame.handPort();

    await frame.send({ type: 'props', props });

    expect(frame.heard).toContainEqual({ type: 'resize', height: expect.any(Number) as number });
  });

  it('puts the theme on its own page as the dark class and colour scheme, without drawing again', async () => {
    const frame = await startFrame();
    await frame.handPort();
    await frame.send({ type: 'props', props });
    const before = drawnWith;

    await frame.send({ type: 'theme', theme: 'dark' });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
    await frame.send({ type: 'theme', theme: 'light' });
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(drawnWith).toBe(before);
  });

  it('takes its port only from its parent', async () => {
    const frame = await startFrame();
    const other = document.createElement('iframe');
    document.body.append(other);

    await frame.handPort(other.contentWindow ?? window);
    await frame.send({ type: 'props', props });

    expect(document.body.textContent).not.toContain('Omar Ali');
  });

  it('drops a badly shaped message from our page and logs it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const frame = await startFrame();
    await frame.handPort();

    await frame.send({ type: 'props', props: { ...props, can: 'everything' } });
    await frame.send({ type: 'theme', theme: 'system' });

    expect(document.body.textContent).toBe('');
    expect(logged).toHaveBeenCalledTimes(2);
  });
});

/** The frame's own React and SDK `/ui` entry, as a UI file reads them. */
const shared = () =>
  Reflect.get(globalThis, sharedObjectName) as {
    react: typeof import('react');
    '@octabyte-io/paperstack-plugin-sdk/ui': Record<string, unknown>;
  };

/** The section props `count` was last drawn with, as a section uses them. */
const given = () =>
  drawnWith as unknown as {
    call: (name: string, input: unknown) => Promise<unknown>;
    api: unknown;
    refresh: () => void;
  };

describe('what the frame asks of our page', () => {
  /** A drawn frame with its port, its requests to our page so far in `heard`. */
  async function drawnFrame() {
    const frame = await startFrame();
    await frame.handPort();
    await frame.send({ type: 'props', props });
    return frame;
  }

  const requests = (heard: unknown[]) =>
    heard.filter((each) => (each as { type: string }).type !== 'resize');

  it('runs call() over the bridge, each answer matched to its request by id', async () => {
    const frame = await drawnFrame();

    const first = given().call('count', { words: true });
    const second = given().call('count', null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [one, two] = requests(frame.heard) as { id: number }[];
    expect(requests(frame.heard)).toEqual([
      { type: 'call', id: one?.id, name: 'count', input: { words: true } },
      { type: 'call', id: two?.id, name: 'count', input: null },
    ]);
    expect(one?.id).not.toBe(two?.id);
    await frame.send({ type: 'answer', id: two?.id, outcome: { ok: true, answer: 2 } });
    await frame.send({
      type: 'answer',
      id: one?.id,
      outcome: { ok: false, code: 'too_busy', message: 'Too busy.' },
    });

    expect(await first).toEqual({ ok: false, code: 'too_busy', message: 'Too busy.' });
    expect(await second).toEqual({ ok: true, answer: 2 });
  });

  it('asks our page to read the document page again on refresh()', async () => {
    const frame = await drawnFrame();

    given().refresh();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(requests(frame.heard)).toEqual([{ type: 'refresh' }]);
  });

  it('sends the SDK’s toast() to our page as plain text, to draw outside the frame', async () => {
    const frame = await drawnFrame();
    const toast = shared()['@octabyte-io/paperstack-plugin-sdk/ui'].toast as (
      message: string,
      options?: { tone: 'error' },
    ) => void;

    toast('Counted');
    toast('Couldn’t count', { tone: 'error' });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(requests(frame.heard)).toEqual([
      { type: 'toast', text: 'Counted', tone: 'success' },
      { type: 'toast', text: 'Couldn’t count', tone: 'error' },
    ]);
    expect(document.body.querySelector('[role="status"]')).toBeNull();
  });

  it('sends the SDK’s copyText() to our page as one copy message, to write the clipboard outside the frame', async () => {
    const frame = await drawnFrame();
    const copyText = shared()['@octabyte-io/paperstack-plugin-sdk/ui'].copyText as (
      text: string,
    ) => Promise<void>;

    await copyText('Starbucks\n4.20');
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(requests(frame.heard)).toEqual([{ type: 'copy', text: 'Starbucks\n4.20' }]);
  });

  /** The section's `api`, as a section reads it. */
  const api = () =>
    given().api as {
      documents: { get: (args: { path: { id: string } }) => Promise<unknown> };
      tags: { create: (args: { body: { name: string } }) => Promise<unknown> };
    };

  /** The frame's one api request so far, once it has gone to our page. */
  async function apiRequest(heard: unknown[]) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [request] = requests(heard) as { id: number; body: ArrayBuffer | null }[];
    if (!request) throw new Error('The frame sent no api request.');
    return request;
  }

  /** An answer of the api with `status` and the JSON `body`, as our page sends it on. */
  const apiAnswer = (status: number, body: unknown) => ({
    ok: true,
    status,
    headers: [['content-type', 'application/json']],
    body: new TextEncoder().encode(JSON.stringify(body)).buffer,
  });

  it('sends api requests to our page over the bridge, and reads the api’s answer', async () => {
    const frame = await drawnFrame();

    const read = api().documents.get({ path: { id: 'd1' } });
    const request = await apiRequest(frame.heard);
    expect(request).toEqual({
      type: 'api',
      id: request.id,
      method: 'GET',
      path: '/api/v1/documents/d1',
      headers: [['accept', 'application/json']],
      body: null,
    });
    await frame.send({ type: 'answer', id: request.id, outcome: apiAnswer(200, { id: 'd1' }) });

    expect(await read).toEqual({ id: 'd1' });
  });

  it('sends an api request’s body and what it is', async () => {
    const frame = await drawnFrame();

    void api()
      .tags.create({ body: { name: 'PDF' } })
      .catch(() => undefined);
    const request = (await apiRequest(frame.heard)) as unknown as {
      method: string;
      path: string;
      headers: [string, string][];
      body: ArrayBuffer;
    };

    expect(request).toMatchObject({ method: 'POST', path: '/api/v1/tags' });
    expect(Object.fromEntries(request.headers)).toMatchObject({
      'content-type': 'application/json',
    });
    expect(new TextDecoder().decode(request.body)).toBe('{"name":"PDF"}');
  });

  it('fails an api request our page refused, such as too busy, with its code', async () => {
    const frame = await drawnFrame();

    const failed = api()
      .documents.get({ path: { id: 'd1' } })
      .catch((caught: unknown) => caught);
    const request = await apiRequest(frame.heard);
    await frame.send({
      type: 'answer',
      id: request.id,
      outcome: { ok: false, code: 'too_busy', message: 'Too busy.' },
    });

    const error = (await failed) as Error;
    expect(error.name).toBe('PaperStackConnectionError');
    expect(error.cause).toMatchObject({ code: 'too_busy', message: 'Too busy.' });
  });

  it('fails an api request the api refused with the api’s own code, turned off included', async () => {
    const frame = await drawnFrame();

    const failed = api()
      .documents.get({ path: { id: 'd1' } })
      .catch((caught: unknown) => caught);
    const request = await apiRequest(frame.heard);
    await frame.send({
      type: 'answer',
      id: request.id,
      outcome: apiAnswer(403, { code: 'plugin_not_enabled', detail: 'Word count is off.' }),
    });

    expect(await failed).toMatchObject({
      name: 'PaperStackError',
      status: 403,
      code: 'plugin_not_enabled',
    });
  });

  it('drops a badly shaped answer and logs it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const frame = await drawnFrame();

    await frame.send({ type: 'answer', id: 'one', outcome: {} });

    expect(logged).toHaveBeenCalledTimes(1);
  });
});

describe('a confirm box in the frame', () => {
  /** Draws a section showing the SDK's ConfirmDialog with `fields`, what it was told in `told`. */
  async function asking(fields: Record<string, unknown> = {}) {
    const told: string[] = [];
    const frame = await startFrame(() => {
      const { react, '@octabyte-io/paperstack-plugin-sdk/ui': ui } = shared();
      return react.createElement(
        ui.ConfirmDialog as (props: Record<string, unknown>) => null,
        {
          open: true,
          question: 'Count again?',
          confirmLabel: 'Count',
          onConfirm: () => told.push('confirm'),
          onCancel: () => told.push('cancel'),
          ...fields,
        },
        'It takes a minute.',
      );
    });
    await frame.handPort();
    await frame.send({ type: 'props', props });
    return told;
  }

  const button = (name: string) =>
    [...document.querySelectorAll('button')].find((each) => each.textContent === name);

  it('shows inside the frame, laid out like InlineConfirm, never as a pop-up', async () => {
    const told = await asking();

    const box = document.querySelector('[role="alertdialog"]');
    expect(box?.getAttribute('aria-label')).toBe('Count again?');
    expect(box?.textContent).toBe('Count again?It takes a minute.CancelCount');
    expect(box?.querySelector('div:last-child')?.className).toContain('flex-wrap');
    expect(document.querySelector('.fixed')).toBeNull();
    expect(document.activeElement).toBe(button('Cancel'));
    button('Count')?.click();
    button('Cancel')?.click();
    expect(told).toEqual(['confirm', 'cancel']);
  });

  it('backs out on Esc, takes no answer while busy, and shows nothing while closed', async () => {
    const told = await asking({ cancelLabel: 'Keep it', busy: true, danger: true });
    document
      .querySelector('[role="alertdialog"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(button('Keep it')?.disabled).toBe(true);
    expect(told).toEqual([]);
    document.body.replaceChildren();

    await asking({ open: false });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('backs out on Esc', async () => {
    const told = await asking();
    document
      .querySelector('[role="alertdialog"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(told).toEqual(['cancel']);
  });
});

describe('a form in the frame', () => {
  it('works when Enter is pressed but sends nothing anywhere', async () => {
    const submitted: string[] = [];
    const frame = await startFrame(() => {
      const { react } = shared();
      return react.createElement(
        'form',
        { action: 'https://example.test/steal', onSubmit: () => submitted.push('submitted') },
        react.createElement('input', { name: 'words' }),
      );
    });
    await frame.handPort();
    await frame.send({ type: 'props', props });

    const sent = new Event('submit', { bubbles: true, cancelable: true });
    document.querySelector('form')?.dispatchEvent(sent);

    expect(submitted).toEqual(['submitted']);
    expect(sent.defaultPrevented).toBe(true);
  });
});

describe('how the frame tells our page it is alive or broken', () => {
  /** What the frame said over its port, past its heights. */
  const told = (heard: unknown[]) =>
    heard.filter((each) => (each as { type: string }).type !== 'resize');

  it('answers our page’s ping with pong', async () => {
    const frame = await startFrame();
    await frame.handPort();

    await frame.send({ type: 'ping' });

    expect(told(frame.heard)).toEqual([{ type: 'pong' }]);
  });

  it('reports a section that throws while drawing as crashed, with its error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const frame = await startFrame(() => {
      throw new Error('No words here');
    });
    await frame.handPort();

    await frame.send({ type: 'props', props });

    // Drawing and reporting can take longer than the send's short settle on a busy machine.
    await vi.waitFor(() => {
      expect(told(frame.heard)).toEqual([{ type: 'crashed', message: 'No words here' }]);
    });
  });

  it('reports a UI file without the section as crashed', async () => {
    const frame = await startFrame();
    defineUI({ sections: {} });
    await frame.handPort();

    await frame.send({ type: 'props', props });

    expect(told(frame.heard)).toEqual([
      { type: 'crashed', message: 'The UI file has no section "count".' },
    ]);
  });

  it('reports an error caught before its port came once the port comes', async () => {
    const frame = await startFrame();

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('Broke on load') }));
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('Broke again') }));
    await frame.handPort();

    expect(told(frame.heard)).toEqual([{ type: 'crashed', message: 'Broke on load' }]);
  });
});
