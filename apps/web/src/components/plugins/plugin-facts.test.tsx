// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginUI } from '@/plugin-ui';
import type { PersonLooking } from '@/signed-in';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

// Plugin facts (ADR 0107): up to three lines a plugin adds at the end of the Facts card, in a
// "From plugins" block, drawn by PaperStack from one read call's answer.

/** The fake api: what `plugin-ui` lists, how each plugin call and document read answers, and the requests made. */
const api = vi.hoisted(() => ({
  plugins: [] as unknown[],
  calls: new Map<string, () => Promise<Response>>(),
  documents: new Map<string, unknown>(),
  asked: [] as string[],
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
        const call = /^\/api\/v1\/plugin-calls\/(.+)$/.exec(pathname);
        if (call) {
          const answer = api.calls.get(call[1] ?? '');
          return answer ? answer() : Promise.reject(new TypeError('offline'));
        }
        const read = /^\/api\/v1\/documents\/([^/]+)$/.exec(pathname);
        const document = read && api.documents.get(read[1] ?? '');
        if (document) return Response.json(document);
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

/** A plugin whose fact lines are `facts` ([key, label, call]), with a change button `stamp`. */
const withFacts = (
  name: string,
  displayName: string,
  facts: [key: string, label: string, call: string][],
): PluginUI => ({
  name,
  displayName,
  version: '1.0.0',
  file: null,
  css: null,
  frame: null,
  toolbar: [
    { key: 'stamp', label: 'Stamp', icon: 'stamp', call: 'stamp', kind: 'change', confirm: null },
  ],
  actions: [],
  sections: [],
  tabs: [],
  facts: facts.map(([key, label, call]) => ({ key, label, call, kind: 'read' })),
  listActions: [],
  rowMenu: [],
});

const autoTag = withFacts('auto-tag', 'Auto-tag', [
  ['tagged', 'Auto-tagged', 'facts'],
  ['reason', 'Reason', 'facts'],
]);

const omar: PersonLooking = {
  id: 'u7',
  name: 'Omar Ali',
  role: 'member',
  can: ['documents.view', 'documents.edit'],
};

/** An answer of the call endpoint giving `facts`. */
const answering = (facts: Record<string, unknown>) => () =>
  Promise.resolve(Response.json({ answer: {}, facts }));

/** A failed call's answer, as the api gives it. */
const failing = (status: number, code: string) => () =>
  Promise.resolve(
    Response.json(
      { type: 'about:blank', title: 'Failed', status, code, detail: 'It failed.' },
      { status },
    ),
  );

beforeEach(() => {
  api.plugins = [autoTag];
  api.calls = new Map([
    [
      'auto-tag/facts',
      answering({ tagged: { value: 'PDF, Word' }, reason: { value: 'File type' } }),
    ],
  ]);
  api.documents = new Map();
  api.asked = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/?document=d1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The Documents list with the details panel of `linked` open, for `person`. */
function showPanel(linked: Document = invoice, person: PersonLooking | undefined = omar) {
  const events = userEvent.setup();
  render(
    <DocumentList
      folders={[]}
      topDocumentCount={1}
      firstPage={{ items: [linked], nextCursor: null }}
      limits={limits}
      canEdit
      canDownload
      canCreateTags={false}
      canDelete={false}
      canManageFolders={false}
      canDeleteFolders={false}
      accessManager={undefined}
      canUpload={false}
      topLevel="edit"
      linked={linked}
      person={person}
    />,
  );
  return events;
}

const panel = () => within(screen.getByRole('dialog', { name: 'Details for Invoice' }));

/** The names of the Facts card's lines, in order, the plugins' block included. */
const factNames = () => {
  const card = panel().getByText('Uploaded by').closest('dl')?.parentElement;
  return [...(card?.querySelectorAll('dt') ?? [])].map((name) => name.textContent);
};

/** The fact line named `name`. */
const lineOf = (name: string) => panel().getByText(name).closest('div') as HTMLElement;

/** The value of the fact line named `name`. */
const valueOf = (name: string) => lineOf(name).querySelector('dd') as HTMLElement;

const callsOf = (call: string) =>
  api.asked.filter((each) => each === `POST /api/v1/plugin-calls/${call}`).length;

describe('plugin facts', () => {
  it('sit after the core facts in a “From plugins” block, each marked with its plugin’s icon', async () => {
    api.plugins = [
      withFacts('notes', 'Notes', [['said', 'Said', 'facts']]),
      autoTag,
      withFacts('bills-b', 'Bills', [['total', 'Total b', 'facts']]),
      withFacts('bills-a', 'Bills', [['total', 'Total a', 'facts']]),
    ];
    for (const name of ['notes', 'bills-a', 'bills-b'])
      api.calls.set(`${name}/facts`, answering({ said: { value: 'Hi' }, total: { value: '£4' } }));
    showPanel();

    await panel().findByText('Said');
    expect(factNames()).toEqual([
      'File name',
      'Type',
      'Size',
      'Uploaded',
      'Uploaded by',
      'Auto-tagged',
      'Reason',
      'Total a',
      'Total b',
      'Said',
    ]);
    expect(panel().getByText('From plugins')).toBeDefined();
    const marks = (name: string) =>
      within(lineOf(name))
        .getAllByRole('img')
        .map((mark) => mark.getAttribute('aria-label'));
    expect(marks('Total a')).toEqual(['Bills']);
    expect(marks('Auto-tagged')).toEqual(['Auto-tag']);
    expect(marks('Said')).toEqual(['Notes']);
    await waitFor(() => {
      expect(valueOf('Auto-tagged').textContent).toBe('PDF, Word');
    });
  });

  it('asks a call shared by two lines once', async () => {
    showPanel();

    await waitFor(() => {
      expect(valueOf('Reason').textContent).toBe('File type');
    });
    expect(valueOf('Auto-tagged').textContent).toBe('PDF, Word');
    expect(callsOf('auto-tag/facts')).toBe(1);
  });

  it('shows “…” while the call is waiting', async () => {
    let answer: (response: Response) => void = () => undefined;
    api.calls.set('auto-tag/facts', () => new Promise((resolve) => (answer = resolve)));
    showPanel();

    await waitFor(() => {
      expect(valueOf('Auto-tagged').textContent).toBe('…');
    });
    expect(valueOf('Reason').textContent).toBe('…');
    answer(
      Response.json({ answer: {}, facts: { tagged: { value: 'PDF' }, reason: { value: null } } }),
    );
    await waitFor(() => {
      expect(valueOf('Auto-tagged').textContent).toBe('PDF');
    });
  });

  it('hides a line answered null, and shows “—” with a note on hover for a line that failed, the others untouched', async () => {
    api.plugins = [
      withFacts('auto-tag', 'Auto-tag', [
        ['tagged', 'Auto-tagged', 'facts'],
        ['reason', 'Reason', 'facts'],
        ['seen', 'Seen', 'facts'],
      ]),
    ];
    api.calls.set(
      'auto-tag/facts',
      answering({ tagged: { value: 'PDF' }, reason: { value: null }, seen: { failed: true } }),
    );
    showPanel();

    await waitFor(() => {
      expect(valueOf('Seen').textContent).toBe('—');
    });
    expect(valueOf('Seen').firstElementChild?.getAttribute('title')).toBe(
      'Auto-tag couldn’t answer',
    );
    expect(panel().queryByText('Reason')).toBeNull();
    expect(valueOf('Auto-tagged').textContent).toBe('PDF');
  });

  it('shows “—” only on the lines of a call that failed, another call’s line untouched', async () => {
    api.plugins = [
      withFacts('auto-tag', 'Auto-tag', [
        ['tagged', 'Auto-tagged', 'facts'],
        ['noted', 'Noted', 'notes'],
      ]),
    ];
    api.calls.set('auto-tag/facts', failing(504, 'plugin_call_timed_out'));
    api.calls.set('auto-tag/notes', answering({ noted: { value: 'Seen today' } }));
    showPanel();

    await waitFor(() => {
      expect(valueOf('Auto-tagged').textContent).toBe('—');
    });
    await waitFor(() => {
      expect(valueOf('Noted').textContent).toBe('Seen today');
    });
  });

  it('shows a long value cut, the full value on hover', async () => {
    const long = 'PDF, Word, Spreadsheet, Image, Text, Presentation, Archive, Audio, Video';
    api.calls.set(
      'auto-tag/facts',
      answering({ tagged: { value: long }, reason: { value: null } }),
    );
    showPanel();

    await waitFor(() => {
      expect(valueOf('Auto-tagged').textContent).toBe(long);
    });
    expect(valueOf('Auto-tagged').firstElementChild?.getAttribute('title')).toBe(long);
  });

  it('asks again after a change to the document', async () => {
    api.documents.set('d1', { ...invoice, updatedAt: '2026-09-11T12:00:00.000Z' });
    api.calls.set('auto-tag/stamp', () => Promise.resolve(Response.json({ answer: 'Stamped' })));
    const events = showPanel();
    await waitFor(() => {
      expect(callsOf('auto-tag/facts')).toBe(1);
    });

    await events.click(panel().getByRole('button', { name: 'Stamp' }));

    await waitFor(() => {
      expect(callsOf('auto-tag/facts')).toBe(2);
    });
  });

  it('asks again when the panel is opened again', async () => {
    const events = showPanel();
    await waitFor(() => {
      expect(valueOf('Auto-tagged').textContent).toBe('PDF, Word');
    });

    await events.click(panel().getByRole('button', { name: 'Close details' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Details for Invoice' })).toBeNull();
    });
    await events.click(screen.getAllByTitle('Invoice')[0] as HTMLElement);

    await waitFor(() => {
      expect(callsOf('auto-tag/facts')).toBe(2);
    });
  });

  it('shows none on a document plugins can’t see, asking nothing', async () => {
    showPanel({ ...invoice, pluginsCanSee: false });

    await panel().findByText('Uploaded by');
    await waitFor(() => {
      expect(api.asked).toContain('GET /api/v1/plugin-ui');
    });
    expect(panel().queryByText('From plugins')).toBeNull();
    expect(callsOf('auto-tag/facts')).toBe(0);
  });

  it('shows none to someone without View on documents', async () => {
    showPanel(invoice, { ...omar, can: [] });

    await panel().findByText('Uploaded by');
    await waitFor(() => {
      expect(api.asked).toContain('GET /api/v1/plugin-ui');
    });
    expect(panel().queryByText('From plugins')).toBeNull();
    expect(callsOf('auto-tag/facts')).toBe(0);
  });
});
