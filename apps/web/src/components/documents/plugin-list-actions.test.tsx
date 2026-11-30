// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import type { Document } from '@/document-list';
import type { FolderLevel } from '@/levels';
import type { components, paths } from '@/lib/api/schema.gen';
import type { PluginUI } from '@/plugin-ui';
import type { PersonLooking } from '@/signed-in';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

type ListAction = components['schemas']['PluginUIListAction'];
type StartedRun = components['schemas']['StartedPluginJobRun'];

/**
 * The fake api: what `plugin-ui` lists, how each start answers (by `<plugin>/<action>`), the
 * answers a run's read gives in turn (the last one again once used up), and the calls made.
 */
const api = vi.hoisted(() => ({
  plugins: [] as unknown[],
  starts: new Map<string, { status: number; body: unknown }>(),
  runReads: [] as unknown[],
  asked: [] as string[],
  started: [] as { path: string; body: unknown }[],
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
        const start = /^\/api\/v1\/plugin-list-actions\/([^/]+)\/([^/]+)$/.exec(pathname);
        if (start && request.method === 'POST') {
          api.started.push({
            path: `${start[1] ?? ''}/${start[2] ?? ''}`,
            body: await request.json(),
          });
          const answer = api.starts.get(`${start[1] ?? ''}/${start[2] ?? ''}`);
          return Response.json(answer?.body ?? {}, { status: answer?.status ?? 500 });
        }
        if (/^\/api\/v1\/plugin-list-actions\/[^/]+\/runs\/[^/]+$/.test(pathname)) {
          const next = api.runReads.length > 1 ? api.runReads.shift() : api.runReads[0];
          return Response.json(next);
        }
        return Response.json({ items: [], nextCursor: null });
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };
const at = '2026-09-10T12:00:00.000Z';

/** Document `id` titled `title`, where the person has `level`, plugins seeing it or not. */
function document(id: string, title: string, level: FolderLevel = 'edit', pluginsCanSee = true) {
  return {
    id,
    title,
    fileName: `${title}.txt`,
    description: '',
    mimeType: 'text/plain',
    sizeBytes: 5,
    versionNumber: 1,
    versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    thumbnailUrl: null,
    thumbnailPending: false,
    level,
    limited: !pluginsCanSee,
    pluginsCanSee,
    createdAt: at,
    createdBy: sara,
    updatedAt: at,
    updatedBy: sara,
    tags: [],
    folder: null,
    values: [],
  } satisfies Document;
}

const invoice = document('d1', 'Invoice');
const notes = document('d2', 'Notes');

/** A list action `key` labelled `label` starting job `job`. */
const action = (key: string, label: string, extra: Partial<ListAction> = {}): ListAction => ({
  key,
  label,
  icon: 'tags',
  job: 'tag-by-type',
  needs: 'documents.edit',
  confirm: null,
  ...extra,
});

/** Plugin `name`, shown as `displayName`, with `listActions` in the selection bar. */
const plugin = (name: string, displayName: string, listActions: ListAction[]): PluginUI => ({
  name,
  displayName,
  version: '1.0.0',
  file: null,
  css: null,
  frame: null,
  toolbar: [],
  actions: [],
  sections: [],
  tabs: [],
  facts: [],
  listActions,
  rowMenu: [],
});

const retag = action('retag', 'Re-tag');
const autoTag = plugin('auto-tag', 'Auto-tag', [retag]);

/** Run `r1` of Auto-tag's job on `itemCount` documents, in `state`, with `failed` ids failed. */
function run(state: StartedRun['state'], itemCount = 2, failed: string[] = []): StartedRun {
  return {
    id: 'r1',
    job: 'tag-by-type',
    jobLabel: 'Tag by file type',
    state,
    itemCount,
    doneCount: itemCount - failed.length,
    failedCount: failed.length,
    failedDocumentIds: failed,
    createdAt: at,
    endedAt: null,
  };
}

const member: PersonLooking = { id: 'u2', name: 'Sara Hill', role: 'member', can: [] };
const admin: PersonLooking = { ...member, role: 'admin', can: ['plugins.manage'] };

beforeEach(() => {
  // The page reads its runs every few seconds: the tests move the clock on.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.plugins = [autoTag];
  api.starts = new Map([['auto-tag/retag', { status: 201, body: run('waiting') }]]);
  api.runReads = [run('running')];
  api.asked = [];
  api.started = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The Documents list of `items`, for someone who may edit, looked at by `person`. */
function showList(items: Document[] = [invoice, notes], person: PersonLooking = member) {
  const events = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
  render(
    <DocumentList
      folders={[]}
      topDocumentCount={items.length}
      firstPage={{ items, nextCursor: null }}
      limits={limits}
      canEdit
      canDownload
      canCreateTags={false}
      canDelete={false}
      canManageFolders={false}
      canDeleteFolders={false}
      accessManager={undefined}
      canUpload={false}
      topLevel="delete"
      person={person}
    />,
  );
  return events;
}

/** Ticks the rows titled `titles` once the plugins are read. */
async function select(events: ReturnType<typeof userEvent.setup>, titles: string[]) {
  await vi.waitFor(() => {
    expect(api.asked).toContain('GET /api/v1/plugin-ui');
  });
  for (const title of titles)
    await events.click(screen.getByRole('checkbox', { name: `Select ${title}` }));
}

const bar = () => within(screen.getByRole('toolbar', { name: 'Selected documents' }));
const pluginButton = (name: string) => bar().findByRole('button', { name });

/** Lets the page read its runs a few times over. */
const waitSeconds = async (seconds: number) => {
  await act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
};

describe('plugin list actions in the selection bar', () => {
  it('sit after Tags ▾ and the Move/Delete slot, A–Z by plugin, the first 2 as buttons and the rest under More ▾', async () => {
    api.plugins = [
      plugin('words', 'Word count', [action('count', 'Count words')]),
      plugin('zz-tag', 'Auto-tag', [retag, action('check', 'Re-check')]),
    ];
    const events = showList();
    await select(events, ['Invoice']);

    const first = await pluginButton('Re-tag');
    const second = bar().getByRole('button', { name: 'Re-check' });
    const tags = bar().getByRole('button', { name: /Tags/ });
    const slot = screen.getByRole('toolbar').querySelector('[data-later-actions]') as Element;
    expect(tags.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(slot.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar().queryByRole('button', { name: 'Count words' })).toBeNull();

    await events.click(bar().getByRole('button', { name: /More/ }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map(({ textContent }) => textContent)).toEqual(['Count words']);
  });

  it('all go under More ▾ on a phone', async () => {
    fakeScreenWidth(true);
    api.plugins = [plugin('zz-tag', 'Auto-tag', [retag, action('check', 'Re-check')])];
    const events = showList();
    await select(events, ['Invoice']);

    await events.click(await pluginButton('More'));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map(({ textContent }) => textContent)).toEqual(['Re-tag', 'Re-check']);
    expect(bar().getByRole('button', { name: /Tags/ })).toBeDefined();
  });

  it('is hidden when no selected document allows it', async () => {
    const hidden = document('d3', 'Hidden', 'edit', false);
    const events = showList([invoice, hidden]);
    await select(events, ['Hidden']);

    await bar().findByRole('button', { name: /Tags/ });
    expect(bar().queryByRole('button', { name: 'Re-tag' })).toBeNull();
    expect(bar().queryByRole('button', { name: /More/ })).toBeNull();
  });

  it('is greyed with "3 of 4" and why on hover when only some selected documents allow it', async () => {
    const items = [invoice, notes, document('d3', 'Memo'), document('d4', 'Plan', 'view')];
    const events = showList(items);
    await select(events, ['Invoice', 'Notes', 'Memo', 'Plan']);

    const button = await pluginButton('Re-tag 3 of 4');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('title')).toBe("You can't edit 1 of the selected documents");
  });

  it('says how many the plugin can’t see', async () => {
    const items = [
      invoice,
      notes,
      document('d3', 'Memo', 'edit', false),
      document('d4', 'Plan', 'edit', false),
    ];
    const events = showList(items);
    await select(events, ['Invoice', 'Notes', 'Memo', 'Plan']);

    const button = await pluginButton('Re-tag 2 of 4');
    expect(button.getAttribute('title')).toBe("Auto-tag can't see 2 of the selected documents");
  });
});

describe('starting a plugin list action', () => {
  it('asks its confirm first, then says it started and clears the selection', async () => {
    api.plugins = [plugin('auto-tag', 'Auto-tag', [{ ...retag, confirm: 'Re-tag them all?' }])];
    const events = showList();
    await select(events, ['Invoice', 'Notes']);

    await events.click(await pluginButton('Re-tag'));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Re-tag them all?')).toBeDefined();
    expect(api.started).toEqual([]);
    await events.click(within(dialog).getByRole('button', { name: 'Re-tag' }));

    expect((await screen.findByRole('status')).textContent).toContain(
      'Started Re-tag on 2 documents',
    );
    expect(api.started).toEqual([{ path: 'auto-tag/retag', body: { documentIds: ['d1', 'd2'] } }]);
    expect(screen.queryByRole('toolbar', { name: 'Selected documents' })).toBeNull();
  });

  it.each([
    ['plugin_off', 'Auto-tag is off right now.'],
    ['plugin_held_off', 'Auto-tag is off right now.'],
    ['plugin_needs_settings', 'Auto-tag needs its settings filled in first. Ask an admin.'],
    ['plugin_too_many_runs', 'Auto-tag is busy. Try again in a while.'],
  ])('says why it can’t start (%s)', async (code, text) => {
    api.starts.set('auto-tag/retag', { status: 409, body: { status: 409, code, detail: 'x' } });
    const events = showList();
    await select(events, ['Invoice']);

    await events.click(await pluginButton('Re-tag'));

    expect((await screen.findByRole('alert')).textContent).toContain(text);
  });

  it('drops the plugin’s items when it was turned off meanwhile', async () => {
    api.starts.set('auto-tag/retag', {
      status: 409,
      body: { status: 409, code: 'plugin_off', detail: 'Auto-tag is off right now.' },
    });
    const events = showList();
    await select(events, ['Invoice']);

    await events.click(await pluginButton('Re-tag'));
    await screen.findByRole('alert');

    expect(bar().queryByRole('button', { name: 'Re-tag' })).toBeNull();
  });

  it('starts a new run on every click', async () => {
    const events = showList();
    await select(events, ['Invoice']);
    await events.click(await pluginButton('Re-tag'));
    await screen.findByText('Started Re-tag on 1 document');
    await select(events, ['Notes']);
    await events.click(await pluginButton('Re-tag'));

    await vi.waitFor(() => {
      expect(api.started).toHaveLength(2);
    });
  });
});

describe('reporting back on a started run', () => {
  /** Starts Re-tag on Invoice and Notes. */
  async function startOnBoth(person: PersonLooking = member) {
    const events = showList([invoice, notes, document('d3', 'Memo')], person);
    await select(events, ['Invoice', 'Notes']);
    await events.click(await pluginButton('Re-tag'));
    await screen.findByText('Started Re-tag on 2 documents');
    return events;
  }

  const row = (title: string) => within(screen.getByRole('row', { name: new RegExp(title) }));
  const listReads = () => api.asked.filter((each) => each === 'GET /api/v1/documents').length;

  it('shows a running pill on its rows, then says it is done and reads the rows again', async () => {
    api.runReads = [run('running'), run('finished')];
    await startOnBoth();
    await waitSeconds(4);

    expect(row('Invoice').getByText('Re-tag…')).toBeDefined();
    expect(row('Notes').getByText('Re-tag…')).toBeDefined();
    expect(row('Memo').queryByText('Re-tag…')).toBeNull();
    const before = listReads();

    await waitSeconds(4);

    expect((await screen.findByRole('status')).textContent).toContain('Re-tag done on 2 documents');
    expect(row('Invoice').queryByText('Re-tag…')).toBeNull();
    expect(listReads()).toBeGreaterThan(before);
    expect(screen.queryByRole('link', { name: 'See run' })).toBeNull();
  });

  it('says how many failed, and "Select the 1" selects exactly those', async () => {
    api.runReads = [run('finished_with_failures', 2, ['d2'])];
    const events = await startOnBoth();
    await waitSeconds(4);

    const toast = await screen.findByText('Re-tag failed on 1 of 2 documents');
    expect(toast).toBeDefined();
    await events.click(screen.getByRole('button', { name: 'Select the 1' }));

    expect(bar().getByText('1 selected')).toBeDefined();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select Notes' }).checked).toBe(
      true,
    );
  });

  it('says it failed when the run failed', async () => {
    api.runReads = [run('failed')];
    await startOnBoth();
    await waitSeconds(4);

    expect((await screen.findByRole('alert')).textContent).toContain('Re-tag failed');
  });

  it('offers Owner and Admins "See run", to the plugin’s page', async () => {
    api.runReads = [run('finished')];
    await startOnBoth(admin);
    await waitSeconds(4);

    await screen.findByText('Re-tag done on 2 documents');
    expect(screen.getByRole('link', { name: 'See run' }).getAttribute('href')).toBe(
      '/settings/plugins',
    );
  });
});
