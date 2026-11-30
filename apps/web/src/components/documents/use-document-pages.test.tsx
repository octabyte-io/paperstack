// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Document, DocumentPage } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import { useDocumentPages } from './use-document-pages';

/**
 * The fake api behind the list: the pages it answers, by the cursor asked for (`first` for none),
 * and the cursor of each page it was asked for, in order.
 */
const api = vi.hoisted(() => ({
  pages: new Map<string, unknown>(),
  asked: [] as string[],
}));

vi.mock('@/lib/api/client', async () => {
  const { default: create } = await import('openapi-fetch');
  return {
    createApiClient: () =>
      create<paths>({
        baseUrl: 'http://web.test',
        fetch: (request: Request) => {
          const cursor = new URL(request.url).searchParams.get('cursor') ?? 'first';
          api.asked.push(cursor);
          const page = api.pages.get(cursor);
          return Promise.resolve(
            page === undefined ? new Response(null, { status: 502 }) : Response.json(page),
          );
        },
      }),
  };
});

const sara = { id: '0190a1b2-c3d4-7e5f-8a9b-000000000021', name: 'Sara Hill', deactivated: false };

/** Document `n`, its thumbnail made, or being made when `pending`. */
function documentNumbered(n: number, pending = false): Document {
  const id = `0190a1b2-c3d4-7e5f-8a9b-0000000001${String(n).padStart(2, '0')}`;
  return {
    id,
    title: `Document ${String(n)}`,
    fileName: `document-${String(n)}.pdf`,
    description: '',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    versionNumber: 1,
    versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    thumbnailUrl: pending ? null : `/api/v1/documents/${id}/versions/1/thumbnail`,
    thumbnailPending: pending,
    level: 'delete',
    limited: false,
    pluginsCanSee: true,
    createdAt: '2026-10-09T16:21:00.000Z',
    createdBy: sara,
    updatedAt: '2026-10-09T16:21:00.000Z',
    updatedBy: sara,
    tags: [],
    folder: null,
    values: [],
  };
}

const ready = (document: Document): Document => ({
  ...document,
  thumbnailUrl: `/api/v1/documents/${document.id}/versions/1/thumbnail`,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
});

const filter = { chosen: [], conditions: [], dropMissing: () => undefined };

/** The list's hook, showing `firstPage` at the top. */
const renderPages = (firstPage: DocumentPage) =>
  renderHook(() => useDocumentPages(firstPage, undefined, filter));

/** Lets `seconds` pass, with every check they start answered. */
async function wait(seconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
  });
}

/** The seconds since the start at which the list asked the api for a page, within `seconds`. */
async function checkTimes(seconds: number) {
  const times: number[] = [];
  for (let second = 1; second <= seconds; second += 1) {
    const before = api.asked.length;
    await wait(1);
    if (api.asked.length > before) times.push(second);
  }
  return times;
}

beforeEach(() => {
  vi.useFakeTimers();
  api.pages.clear();
  api.asked = [];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('re-checking rows whose thumbnail is being made', () => {
  it('checks at 5, 10, 20 and 40 s, then every 60 s, and stops after about 10 minutes', async () => {
    const pending = documentNumbered(1, true);
    const firstPage = { items: [pending], nextCursor: null };
    api.pages.set('first', firstPage);
    renderPages(firstPage);

    expect(await checkTimes(700)).toEqual([
      5, 10, 20, 40, 100, 160, 220, 280, 340, 400, 460, 520, 580,
    ]);
  });

  it('opens the window again on each upload', async () => {
    const pending = documentNumbered(1, true);
    const firstPage = { items: [pending], nextCursor: null };
    api.pages.set('first', firstPage);
    const { result } = renderPages(firstPage);
    await wait(590);

    act(() => {
      result.current.added(documentNumbered(2));
    });
    api.asked = [];

    expect(await checkTimes(700)).toEqual([
      5, 10, 20, 40, 100, 160, 220, 280, 340, 400, 460, 520, 580,
    ]);
  });

  it('opens the window again when a new version is added or restored', async () => {
    const pending = documentNumbered(1, true);
    const firstPage = { items: [pending], nextCursor: null };
    api.pages.set('first', firstPage);
    const { result } = renderPages(firstPage);
    await wait(590);

    act(() => {
      result.current.edited({ ...pending, versionNumber: 2 });
    });
    api.asked = [];

    expect(await checkTimes(700)).toEqual([
      5, 10, 20, 40, 100, 160, 220, 280, 340, 400, 460, 520, 580,
    ]);
  });

  it('keeps the window as it was after an edit that adds no version', async () => {
    const pending = documentNumbered(1, true);
    const firstPage = { items: [pending], nextCursor: null };
    api.pages.set('first', firstPage);
    const { result } = renderPages(firstPage);
    await wait(590);

    act(() => {
      result.current.edited({ ...pending, title: 'Renamed' });
    });
    api.asked = [];

    expect(await checkTimes(700)).toEqual([]);
  });

  it('checks at once when the person comes back to the tab, and never while it is hidden', async () => {
    const pending = documentNumbered(1, true);
    const firstPage = { items: [pending], nextCursor: null };
    api.pages.set('first', firstPage);
    renderPages(firstPage);
    const showTab = (state: 'visible' | 'hidden') => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };

    showTab('hidden');
    await wait(30);
    expect(api.asked).toEqual([]);

    showTab('visible');
    await wait(0);
    expect(api.asked).toEqual(['first']);
  });

  it('never checks when no row shown is waiting for its thumbnail', async () => {
    const firstPage = { items: [documentNumbered(1)], nextCursor: null };
    api.pages.set('first', firstPage);
    renderPages(firstPage);

    await wait(700);

    expect(api.asked).toEqual([]);
  });

  it('loads again only the page holding the waiting row, and replaces its rows in place', async () => {
    const [one, two, three, four] = [1, 2, 3, 4].map((n) => documentNumbered(n, n === 3));
    if (!one || !two || !three || !four) throw new Error('No documents');
    const firstPage = { items: [one, two], nextCursor: 'page-2' };
    api.pages.set('page-2', { items: [three, four], nextCursor: null });
    const { result } = renderPages(firstPage);
    act(() => {
      result.current.showMore();
    });
    await wait(0);
    api.asked = [];
    api.pages.set('page-2', { items: [ready(three), four], nextCursor: null });

    await wait(5);

    expect(api.asked).toEqual(['page-2']);
    expect(result.current.list.items).toEqual([one, two, ready(three), four]);
    await wait(700);
    expect(api.asked).toEqual(['page-2']);
  });
});
