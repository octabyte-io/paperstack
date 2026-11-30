// @vitest-environment jsdom
import { type PaperStack, PaperStackError } from '@octabyte-io/paperstack-api-client';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { type ReactNode, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import { PluginFileLoading } from '@/components/plugins/plugin-sections';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginUI } from '@/plugin-ui';
import type { PersonLooking } from '@/signed-in';
import { fakeFrame } from '@/testing/fake-frame';
import { expectLearnMore } from '@/testing/learn-more';
import {
  answerInvoice,
  fakeScreenFetch,
  ReadingThroughApi,
  readThrough,
} from '@/testing/screen-fetch';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

/** The fake api: what `plugin-ui` lists, how each plugin call answers, and the calls made. */
const api = vi.hoisted(() => ({
  plugins: [] as unknown[],
  calls: new Map<string, () => Promise<Response>>(),
  asked: [] as string[],
  sent: [] as unknown[],
  /** The document as `GET /documents/d1` reads it, when it answers. */
  document: undefined as object | undefined,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const { pathname } = new URL(request.url);
        api.asked.push(`${request.method} ${pathname}`);
        if (pathname === '/api/v1/plugin-ui') return Response.json({ plugins: api.plugins });
        if (pathname === '/api/v1/documents/d1' && api.document) return Response.json(api.document);
        const call = /^\/api\/v1\/plugin-calls\/(.+)$/.exec(pathname);
        if (call) {
          api.sent.push(await request.json());
          const answer = api.calls.get(call[1] ?? '');
          return answer ? answer() : Promise.reject(new TypeError('offline'));
        }
        return Response.json({ items: [], nextCursor: null });
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

const invoice = {
  id: 'd1',
  title: 'Invoice',
  fileName: 'Invoice.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 12,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'edit',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-09-10T12:00:00.000Z',
  createdBy: sara,
  updatedAt: '2026-09-10T12:00:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [],
} satisfies Document;

const fileAddress = '/api/v1/plugins/auto-tag/ui/3f9a1c.js';
const cssAddress = '/api/v1/plugins/auto-tag/ui/77aa01.css';

/** Auto-tag with its "Auto-tag" section, and `toolbar` as its toolbar. */
const autoTag = (fields: Partial<PluginUI> = {}): PluginUI => ({
  name: 'auto-tag',
  displayName: 'Auto-tag by file type',
  version: '1.0.0',
  file: fileAddress,
  css: null,
  frame: null,
  toolbar: [],
  actions: [],
  sections: [{ key: 'reason', title: 'Auto-tag', call: 'reason', kind: 'read' }],
  tabs: [],
  facts: [],
  listActions: [],
  rowMenu: [],
  ...fields,
});

const omar: PersonLooking = {
  id: 'u7',
  name: 'Omar Ali',
  role: 'viewer',
  can: ['documents.view'],
};

/** The section props as a fake section reads them. */
interface Props {
  document: { title: string; extension: string };
  person: { name: string; role: string; language: string };
  can: (action: string) => boolean;
  call: (name: string, input: unknown) => Promise<{ ok: boolean; answer?: unknown }>;
  refresh: () => void;
  plugin: { name: string; version: string };
  api: PaperStack;
}

/** A fake UI file whose `reason` section is `reason`. */
const fileWith = (reason: (props: Props) => ReactNode) => ({
  default: { sections: { reason } },
});

/** A section that says what it was given. */
function Telling({ document, person, can, plugin }: Props) {
  return (
    <p>
      {document.title} ({document.extension}) for {person.name}, a {person.role} reading{' '}
      {person.language}
      {can('documents.view') ? ', who may view' : ''}
      {can('documents.edit') ? ', who may edit' : ''} · {plugin.name} {plugin.version}
    </p>
  );
}

let load: ReturnType<typeof vi.fn<(address: string) => Promise<unknown>>>;

beforeEach(() => {
  api.plugins = [autoTag()];
  api.calls = new Map();
  api.asked = [];
  api.sent = [];
  api.document = undefined;
  load = vi.fn(() => Promise.resolve(fileWith(Telling)));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/?document=d1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const link of document.head.querySelectorAll('link')) link.remove();
});

/** The Documents list with the details panel of `linked` open, for `person`. */
function showPanel(linked: Document = invoice, person: PersonLooking | undefined = omar) {
  const events = userEvent.setup();
  render(
    <PluginFileLoading value={load}>
      <DocumentList
        folders={[]}
        topDocumentCount={1}
        firstPage={{ items: [linked], nextCursor: null }}
        limits={limits}
        canEdit={false}
        canDownload
        canCreateTags={false}
        canDelete={false}
        canManageFolders={false}
        canDeleteFolders={false}
        accessManager={undefined}
        canUpload={false}
        topLevel="view"
        linked={linked}
        person={person}
      />
    </PluginFileLoading>,
  );
  return events;
}

const details = () => within(screen.getByRole('dialog', { name: 'Details for Invoice' }));
const section = () => details().findByRole('region', { name: 'Auto-tag' });
const readsOfPluginUI = () => api.asked.filter((each) => each === 'GET /api/v1/plugin-ui').length;

describe('a plugin section', () => {
  it('shows under Tags, titled from the manifest, drawn from its UI file with the section props', async () => {
    showPanel();

    const shown = await section();
    expect(within(shown).getByRole('heading', { name: 'Auto-tag' })).toBeDefined();
    expect(
      await within(shown).findByText(
        'Invoice (pdf) for Omar Ali, a viewer reading de-DE, who may view · auto-tag 1.0.0',
      ),
    ).toBeDefined();
    const tags = details().getByRole('region', { name: 'Tags' });
    expect(tags.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(load).toHaveBeenCalledWith(fileAddress);
    // What the plugin draws itself is marked as the plugin's.
    expect(shown.querySelector('[data-plugin="auto-tag"]')?.textContent).toContain('Omar Ali');
  });

  it('runs its plugin’s calls on the document through call()', async () => {
    api.calls.set('auto-tag/reason', () =>
      Promise.resolve(Response.json({ answer: { reason: 'File type is PDF' } })),
    );
    load.mockResolvedValue(
      fileWith(function Asking({ call }: Props) {
        const [said, setSaid] = useState('');
        useEffect(() => {
          void call('reason', { why: true }).then((outcome) => {
            setSaid(JSON.stringify(outcome));
          });
        }, [call]);
        return <p>{said}</p>;
      }),
    );
    showPanel();

    expect(
      await within(await section()).findByText(
        JSON.stringify({ ok: true, answer: { reason: 'File type is PDF' } }),
      ),
    ).toBeDefined();
    expect(api.asked).toContain('POST /api/v1/plugin-calls/auto-tag/reason');
    expect(api.sent).toEqual([{ documentId: 'd1', input: { why: true } }]);
  });

  it('keeps the same call() and its own state as refresh() reads the document again', async () => {
    load.mockResolvedValue(
      fileWith(function Refreshing({ document, call, refresh }: Props) {
        const [calls] = useState(() => new Set<unknown>());
        calls.add(call);
        const [presses, setPresses] = useState(0);
        return (
          <button
            type="button"
            onClick={() => {
              setPresses((before) => before + 1);
              refresh();
            }}
          >
            {document.title}, {calls.size} call, {presses} presses
          </button>
        );
      }),
    );
    const events = showPanel();
    const shown = await section();
    api.document = { ...invoice, title: 'Invoice, paid' };

    await events.click(await within(shown).findByRole('button', { name: /Invoice/u }));

    expect(
      await within(shown).findByRole('button', { name: 'Invoice, paid, 1 call, 1 presses' }),
    ).toBeDefined();
    expect(api.asked).toContain('GET /api/v1/documents/d1');
  });

  it('reads the api through api as the person looking, naming its plugin', async () => {
    const browser = fakeScreenFetch();
    answerInvoice(browser);
    load.mockResolvedValue(fileWith(ReadingThroughApi));
    showPanel();

    expect(await within(await section()).findByText('Read Invoice')).toBeDefined();
    expect(browser.sent).toEqual(readThrough('auto-tag'));
  });

  it('gets the api’s refusal from api as its code, turned off included', async () => {
    const browser = fakeScreenFetch();
    browser.answer = () =>
      Promise.resolve(
        Response.json(
          { code: 'plugin_not_enabled', detail: 'Auto-tag is turned off.' },
          { status: 403 },
        ),
      );
    load.mockResolvedValue(
      fileWith(function Reading({ api: client }: Props) {
        const [said, setSaid] = useState('');
        useEffect(() => {
          client.tags.list().catch((error: unknown) => {
            if (error instanceof PaperStackError) setSaid(`Refused: ${error.code}`);
          });
        }, [client]);
        return <p>{said}</p>;
      }),
    );
    showPanel();

    expect(await within(await section()).findByText('Refused: plugin_not_enabled')).toBeDefined();
  });

  it('shows a quiet placeholder while its file loads', async () => {
    load.mockReturnValue(new Promise(() => undefined));
    showPanel();

    expect(within(await section()).getByLabelText('Loading')).toBeDefined();
  });

  it('says “Couldn’t load” when its file fails to load', async () => {
    load.mockRejectedValue(new Error('404'));
    showPanel();

    expect(await within(await section()).findByText('Couldn’t load')).toBeDefined();
  });

  it('says “Couldn’t load” when its file hasn’t loaded after 10 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    load.mockReturnValue(new Promise(() => undefined));
    showPanel();
    const shown = await section();
    expect(within(shown).getByLabelText('Loading')).toBeDefined();
    // The section's effects have run: its file is asked for.
    await waitFor(() => {
      expect(load).toHaveBeenCalled();
    });

    act(() => {
      vi.advanceTimersByTime(9_000);
    });
    expect(within(shown).queryByText('Couldn’t load')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(within(shown).getByText('Couldn’t load')).toBeDefined();
  });

  it('says “Couldn’t show this part” when it throws, logs it under the plugin’s name, and Try again draws it afresh', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let broken = true;
    load.mockResolvedValue(
      fileWith(function Flaky(props: Props) {
        if (broken) throw new Error('Out of tags');
        return <Telling {...props} />;
      }),
    );
    const events = showPanel();
    const shown = await section();

    expect(await within(shown).findByText('Couldn’t show this part')).toBeDefined();
    expect(
      logged.mock.calls.some(
        (args) => String(args[0]).includes('auto-tag') && args.some((arg) => arg instanceof Error),
      ),
    ).toBe(true);
    broken = false;
    await events.click(within(shown).getByRole('button', { name: 'Try again' }));
    expect(await within(shown).findByText(/for Omar Ali/)).toBeDefined();
  });

  it('says “Couldn’t show this part” when its file lacks the section’s key', async () => {
    load.mockResolvedValue({ default: { sections: { other: Telling } } });
    showPanel();

    expect(await within(await section()).findByText('Couldn’t show this part')).toBeDefined();
  });

  it('adds its plugin’s CSS to the page before its file loads', async () => {
    api.plugins = [autoTag({ css: cssAddress })];
    const cssThen: (string | null | undefined)[] = [];
    load.mockImplementation(() => {
      cssThen.push(document.head.querySelector('link[rel="stylesheet"]')?.getAttribute('href'));
      return Promise.resolve(fileWith(Telling));
    });
    showPanel();

    await within(await section()).findByText(/for Omar Ali/);
    expect(cssThen).toEqual([cssAddress]);
  });

  it('is hidden where plugins can’t see the document, loading nothing', async () => {
    showPanel({ ...invoice, limited: true, pluginsCanSee: false });
    await waitFor(() => {
      expect(readsOfPluginUI()).toBe(1);
    });

    expect(details().queryByRole('region', { name: 'Auto-tag' })).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('leaves its plugin’s buttons working when its file fails', async () => {
    api.plugins = [
      autoTag({
        toolbar: [
          {
            key: 'hello',
            label: 'Say hello',
            icon: 'hand',
            call: 'hello',
            kind: 'read',
            confirm: null,
          },
        ],
      }),
    ];
    api.calls.set('auto-tag/hello', () =>
      Promise.resolve(Response.json({ answer: { message: 'Hello!' } })),
    );
    load.mockRejectedValue(new Error('404'));
    const events = showPanel();
    await within(await section()).findByText('Couldn’t load');

    await events.click(details().getByRole('button', { name: 'Say hello' }));
    expect((await screen.findByRole('status')).textContent).toContain('Hello!');
  });
});

describe('the "Learn more" link of an official plugin section', () => {
  it('links the OCR section to "The OCR status" in the User guide', async () => {
    api.plugins = [
      autoTag({
        name: 'ocr',
        sections: [{ key: 'ocr', title: 'OCR', call: 'status', kind: 'read' }],
      }),
    ];
    showPanel();

    expectLearnMore(await details().findByRole('region', { name: 'OCR' }), {
      topic: 'the OCR status',
      page: 'user/ocr.md',
      heading: 'the-ocr-status',
    });
  });

  it('links the AI suggestions section to "Accept or reject a suggestion" in the User guide', async () => {
    api.plugins = [
      autoTag({
        name: 'ai',
        sections: [
          { key: 'suggestions', title: 'AI suggestions', call: 'suggestions', kind: 'read' },
        ],
      }),
    ];
    showPanel();

    expectLearnMore(await details().findByRole('region', { name: 'AI suggestions' }), {
      topic: 'AI suggestions',
      page: 'user/ai-suggestions.md',
      heading: 'accept-or-reject-a-suggestion',
    });
  });

  it('shows on no other plugin section, nor on a sandboxed one named like OCR', async () => {
    api.plugins = [
      autoTag(),
      autoTag({
        name: 'ocr',
        file: null,
        frame: '/api/v1/plugins/ocr/ui/3f9a1c/frame',
        sections: [{ key: 'ocr', title: 'Not the OCR', call: null, kind: 'read' }],
      }),
    ];
    showPanel();

    for (const name of ['Auto-tag', 'Not the OCR']) {
      const shown = await details().findByRole('region', { name });
      expect(within(shown).queryByRole('link', { name: /Learn more/ })).toBeNull();
    }
  });
});

describe('a plugin section of a plugin that isn’t official', () => {
  const frameAddress = '/api/v1/plugins/word-count/ui/3f9a1c/frame';

  it('shows under Tags in a sandboxed frame of its frame page, loading no UI file in our page', async () => {
    api.plugins = [
      autoTag({
        name: 'word-count',
        displayName: 'Word count',
        file: null,
        frame: frameAddress,
        sections: [{ key: 'count', title: 'Word count', call: null, kind: 'read' }],
      }),
    ];
    showPanel();

    const shown = await details().findByRole('region', { name: 'Word count' });
    const frame = within(shown).getByTitle('Word count');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(frame.getAttribute('src')?.startsWith(`${frameAddress}#`)).toBe(true);
    expect(within(shown).getByLabelText('Loading')).toBeDefined();
    const tags = details().getByRole('region', { name: 'Tags' });
    expect(tags.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
  });

  it('reads the document again when its frame asks to refresh, and sends the frame the new props', async () => {
    api.plugins = [
      autoTag({
        name: 'word-count',
        file: null,
        frame: frameAddress,
        sections: [{ key: 'count', title: 'Word count', call: null, kind: 'read' }],
      }),
    ];
    showPanel();
    const shown = await details().findByRole('region', { name: 'Word count' });
    const frame = fakeFrame(within(shown).getByTitle<HTMLIFrameElement>('Word count'));
    frame.ready();
    await frame.messages(2);
    api.document = { ...invoice, title: 'Invoice, paid' };

    await frame.send({ type: 'refresh' });

    const received = await frame.messages(3);
    expect(api.asked).toContain('GET /api/v1/documents/d1');
    expect(received[2]).toMatchObject({
      type: 'props',
      props: { document: { id: 'd1', title: 'Invoice, paid' } },
    });
  });

  it('leaves an official plugin’s section drawn natively beside it', async () => {
    api.plugins = [
      autoTag({
        name: 'word-count',
        file: null,
        frame: frameAddress,
        sections: [{ key: 'count', title: 'Word count', call: null, kind: 'read' }],
      }),
      autoTag(),
    ];
    showPanel();

    const native = await section();
    expect(await within(native).findByText(/for Omar Ali/)).toBeDefined();
    expect(native.querySelector('iframe')).toBeNull();
    expect(load).toHaveBeenCalledWith(fileAddress);
  });
});
