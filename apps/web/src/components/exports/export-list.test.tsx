// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Export } from '@/export-view';
import type { paths } from '@/lib/api/schema.gen';
import { ExportList } from './export-list';

/** The fake api: what reading each export answers, and every call it was sent. */
const api = vi.hoisted(() => ({
  reads: new Map<string, object>(),
  sent: [] as string[],
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        api.sent.push(`${request.method} ${pathname}`);
        const id = /^\/api\/v1\/exports\/([^/]+)/.exec(pathname)?.[1] ?? '';
        if (request.method === 'DELETE')
          return Promise.resolve(new Response(null, { status: 204 }));
        if (pathname.endsWith('/cancel'))
          return Promise.resolve(Response.json({ ...api.reads.get(id), state: 'cancelled' }));
        const read = api.reads.get(id);
        return Promise.resolve(
          read ? Response.json(read) : Response.json({ code: 'export_not_found' }, { status: 404 }),
        );
      },
    }),
}));

const MB = 1024 * 1024;

function exportOf(id: string, state: Export['state'], more: Partial<Export> = {}): Export {
  return {
    id,
    state,
    origin: 'web',
    scope: 'folder',
    scopeName: 'Invoices 2026',
    folderId: 'f1',
    versions: 'all',
    documentCount: 5000,
    leftOutCount: 0,
    documentsDone: 0,
    bytesWritten: 0,
    fileName: null,
    sizeBytes: null,
    problem: null,
    asOf: null,
    createdAt: '2026-11-04T09:12:00.000Z',
    readyAt: null,
    keepUntil: null,
    finishedAt: null,
    ...more,
  };
}

const building = exportOf('e3', 'running', { documentsDone: 1240, scopeName: 'Clients' });
const ready = exportOf('e2', 'ready', {
  scope: 'selection',
  scopeName: '3 selected documents',
  folderId: null,
  versions: 'current',
  leftOutCount: 12,
  fileName: 'PaperStack export - Selection - 2026-11-04.zip',
  sizeBytes: 164 * MB,
  keepUntil: '2026-11-11T10:00:00.000Z',
});
const expired = exportOf('e1', 'expired', {
  scope: 'organization',
  scopeName: 'Acme Inc.',
  folderId: null,
  origin: 'command_line',
  keepUntil: '2026-11-02T10:00:00.000Z',
});
const cancelled = exportOf('e0', 'cancelled', { scopeName: 'Old receipts' });

beforeEach(() => {
  api.reads = new Map();
  api.sent = [];
});

afterEach(() => {
  cleanup();
});

const rowOf = (name: string) =>
  screen.getAllByRole('listitem').find((row) => within(row).queryByText(name, { exact: true }));

function showList(exports: Export[]) {
  render(<ExportList exports={exports} />);
  return userEvent.setup();
}

describe('the Exports page list', () => {
  it('shows each export, newest first, with its status, start, marks and buttons', () => {
    showList([building, ready, expired, cancelled]);

    expect(screen.getByRole('heading', { name: 'Exports', level: 1 })).toBeTruthy();
    expect(
      screen.getByText(
        'Each export is kept 7 days after it is ready. Only you can download yours.',
      ),
    ).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((row) => row.getAttribute('data-export'))).toEqual([
      'e3',
      'e2',
      'e1',
      'e0',
    ]);

    const live = within(rowOf('Clients') ?? document.body);
    expect(live.getByText('Building… 1,240 of 5,000 documents')).toBeTruthy();
    expect(live.getByRole('progressbar', { name: 'Exporting Clients' })).toBeTruthy();
    expect(live.getByText(/^Started /)).toBeTruthy();
    expect(live.getByText('All versions')).toBeTruthy();
    expect(live.getByRole('button', { name: 'Cancel the export of Clients' })).toBeTruthy();
    expect(live.queryByRole('link', { name: /^Download/ })).toBeNull();

    const done = within(rowOf('3 selected documents') ?? document.body);
    expect(done.getByText(/^Ready · 164 MB · kept until /)).toBeTruthy();
    expect(done.getByText('Current version only · 12 left out')).toBeTruthy();
    expect(
      done
        .getByRole('link', { name: 'Download the export of 3 selected documents' })
        .getAttribute('href'),
    ).toBe('/api/v1/exports/e2/download');
    expect(
      done.getByRole('button', { name: 'Delete the export of 3 selected documents' }),
    ).toBeTruthy();
    expect(done.queryByRole('button', { name: /^Cancel/ })).toBeNull();
    expect(done.queryByText('From the command line')).toBeNull();
  });

  it('fades expired and cancelled exports and gives them no buttons', () => {
    showList([building, expired, cancelled]);

    for (const name of ['Acme Inc.', 'Old receipts']) {
      const row = rowOf(name);
      expect(row?.className).toContain('opacity-60');
      expect(within(row ?? document.body).queryAllByRole('button')).toEqual([]);
      expect(within(row ?? document.body).queryAllByRole('link')).toEqual([]);
    }
    expect(rowOf('Clients')?.className).not.toContain('opacity-60');
    const old = within(rowOf('Acme Inc.') ?? document.body);
    expect(old.getByText(/^Expired on /)).toBeTruthy();
    expect(old.getByText('From the command line')).toBeTruthy();
    expect(within(rowOf('Old receipts') ?? document.body).getByText('Cancelled')).toBeTruthy();
  });

  it('cancels a live export at once, and its row fades', async () => {
    api.reads.set(building.id, building);
    const user = showList([building]);

    await user.click(screen.getByRole('button', { name: 'Cancel the export of Clients' }));

    await waitFor(() => {
      expect(within(rowOf('Clients') ?? document.body).getByText('Cancelled')).toBeTruthy();
    });
    expect(api.sent).toContain('POST /api/v1/exports/e3/cancel');
    expect(rowOf('Clients')?.className).toContain('opacity-60');
    expect(within(rowOf('Clients') ?? document.body).queryAllByRole('button')).toEqual([]);
  });

  it('deletes a ready export at once, and its row leaves', async () => {
    const user = showList([building, ready]);

    await user.click(
      screen.getByRole('button', { name: 'Delete the export of 3 selected documents' }),
    );

    await waitFor(() => {
      expect(rowOf('3 selected documents')).toBeUndefined();
    });
    expect(api.sent).toContain('DELETE /api/v1/exports/e2');
  });

  it('follows a live export until it is ready', async () => {
    api.reads.set(building.id, { ...ready, id: building.id, scopeName: 'Clients' });
    showList([building]);

    await waitFor(
      () => {
        expect(
          within(rowOf('Clients') ?? document.body).getByRole('link', {
            name: 'Download the export of Clients',
          }),
        ).toBeTruthy();
      },
      { timeout: 5000 },
    );
    expect(api.sent).toContain('GET /api/v1/exports/e3');
  });

  it('says where Export lives when there are no exports', () => {
    showList([]);

    expect(screen.getByText('No exports yet')).toBeTruthy();
    expect(
      screen.getByText(
        'Export a folder from its ⋯ menu, or select documents and choose Export. Owners and Admins can export the whole organization from Settings › Organization.',
      ),
    ).toBeTruthy();
    expect(screen.queryAllByRole('listitem')).toEqual([]);
  });
});
