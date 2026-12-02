// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

/**
 * The fake api: what `/preview` answers for each document (any other call finds nothing), and the
 * preview addresses it was asked for.
 */
const api = vi.hoisted(() => ({
  previews: new Map<string, () => Response>(),
  asked: [] as string[],
  /** Answers an edit of a document's details. */
  edit: undefined as ((request: Request) => Promise<Response>) | undefined,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
}));

vi.mock('@/lib/api/client', async () => {
  const { wordRateLimits } = await import('@/lib/api/rate-limited');
  const createApiClient = () => {
    const client = createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        if (request.method === 'PATCH') {
          return api.edit ? api.edit(request) : Promise.reject(new TypeError('offline'));
        }
        const answer = /^\/api\/v1\/documents\/([^/]+)\/preview$/.exec(pathname);
        if (!answer) return Promise.resolve(Response.json({ items: [], nextCursor: null }));
        api.asked.push(pathname);
        const preview = api.previews.get(answer[1] ?? '');
        return preview ? Promise.resolve(preview()) : Promise.reject(new TypeError('offline'));
      },
    });
    // As the shared browser-side client does.
    client.use(wordRateLimits());
    return client;
  };
  return { createApiClient };
});

/**
 * jsdom can't draw a PDF, so the drawer is a stand-in: a file reading `pages:<n>` loads as `n`
 * pages (each `[data-page]` lies 500px below the last, so scrolling can be faked), anything else
 * fails to load.
 */
vi.mock('@/components/documents/pdf-pages', async () => {
  const { useEffect } = await import('react');
  return {
    default: function StandInPages({
      data,
      onLoaded,
      onFailed,
    }: {
      data: ArrayBuffer;
      onLoaded: (pages: number) => void;
      onFailed: () => void;
    }) {
      const pages = Number(/^pages:(\d+)$/.exec(new TextDecoder().decode(data))?.[1] ?? 0);
      useEffect(() => {
        if (pages > 0) onLoaded(pages);
        else onFailed();
      }, [pages, onLoaded, onFailed]);
      return Array.from({ length: pages }, (_, index) => (
        <div
          key={index}
          data-page={index + 1}
          ref={(page) => {
            if (page) Object.defineProperty(page, 'offsetTop', { value: index * 500 });
          }}
        >
          {`Drawn page ${String(index + 1)}`}
        </div>
      ));
    },
  };
});

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

/** A document of the list, saved as `fileName` of type `mimeType` and `sizeBytes` long. */
function document(id: string, title: string, fileName: string, mimeType: string, sizeBytes = 4096) {
  return {
    id,
    title,
    fileName,
    description: '',
    mimeType,
    sizeBytes,
    versionNumber: 1,
    versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    thumbnailUrl: null,
    thumbnailPending: false,
    level: 'delete',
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
}

const photo = document('d1', 'Site photo', 'Site photo.jpg', 'image/jpeg');
const notes = document('d2', 'Meeting notes', 'Meeting notes.txt', 'text/plain', 28);
const contract = document(
  'd3',
  'Contract',
  'Contract.docx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
);

const report = document('d4', 'Annual report', 'Annual report.pdf', 'application/pdf');

const accented = 'Café crème, naïve façade: Grüße aus Köln.';

beforeEach(() => {
  api.previews = new Map([
    ['d1', () => new Response(new Blob(['jpg'], { type: 'image/jpeg' }))],
    ['d2', () => new Response(accented, { headers: { 'content-type': 'text/plain' } })],
    ['d4', () => new Response('pages:3', { headers: { 'content-type': 'application/pdf' } })],
  ]);
  api.asked = [];
  api.edit = undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  // jsdom has no object URLs.
  URL.createObjectURL = () => 'blob:photo';
  URL.revokeObjectURL = () => undefined;
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/?tag=t1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The Documents list of `items` (the photo, the notes and the contract), for someone who may download (and
 * may or may not edit), opened from a link to `linked` (with its preview open when `preview`).
 */
function showList({
  canEdit = true,
  canDownload = true,
  linked,
  preview = false,
  items = [photo, notes, contract, report],
}: {
  canEdit?: boolean;
  canDownload?: boolean;
  linked?: Document;
  preview?: boolean;
  items?: Document[];
} = {}) {
  const events = userEvent.setup();
  render(
    <DocumentList
      folders={[]}
      topDocumentCount={items.length}
      firstPage={{ items, nextCursor: null }}
      limits={limits}
      canEdit={canEdit}
      canDownload={canDownload}
      canCreateTags={false}
      canDelete={false}
      canManageFolders={false}
      canDeleteFolders={false}
      accessManager={undefined}
      canUpload
      topLevel="delete"
      linked={linked}
      linkedPreview={preview}
    />,
  );
  return events;
}

const rowOf = (title: string) => screen.getByRole('row', { name: new RegExp(title) });
/** The row's type cell: a spot on the row away from its title, which links to the document page. */
const beside = (title: string) => within(rowOf(title)).getAllByRole('cell')[1] as HTMLElement;
const viewer = (title: string) => screen.getByRole('dialog', { name: `Preview of ${title}` });
const noViewer = () => screen.queryByRole('dialog', { name: /^Preview of/ });
const details = (title: string) => screen.getByRole('dialog', { name: `Details for ${title}` });
const address = () => window.location.pathname + window.location.search;

/** Opens the viewer on `title` from its row's eye button. */
async function preview(events: ReturnType<typeof showList>, title: string) {
  await events.click(within(rowOf(title)).getByRole('button', { name: `Preview ${title}` }));
  return viewer(title);
}

describe('opening the viewer', () => {
  it('opens from the row’s eye button, with its own address on top of the details link', async () => {
    await preview(showList(), 'Site photo');
    expect(address()).toBe('/?tag=t1&document=d1&preview');
  });

  it('leaves a plain row click opening the details panel', async () => {
    const events = showList();
    await events.click(beside('Site photo'));
    expect(details('Site photo')).toBeDefined();
    expect(noViewer()).toBeNull();
    expect(address()).toBe('/?tag=t1&document=d1');
  });

  it('opens straight away from a preview link', () => {
    window.history.replaceState(null, '', '/?tag=t1&document=d1&preview');
    showList({ linked: photo, preview: true });
    expect(viewer('Site photo')).toBeDefined();
  });

  it('shows the eye button to a Viewer, and at View, where the row has no download icon', () => {
    showList({ canEdit: false });
    expect(within(rowOf('Site photo')).getByRole('button', { name: 'Preview Site photo' }));
    cleanup();
    showList({ items: [{ ...photo, level: 'view' }] });
    const row = within(rowOf('Site photo'));
    expect(row.getByRole('button', { name: 'Preview Site photo' })).toBeDefined();
    expect(row.queryByRole('link', { name: 'Download Site photo' })).toBeNull();
  });

  it('offers no Download in the viewer at View', async () => {
    const shown = await preview(showList({ items: [{ ...photo, level: 'view' }] }), 'Site photo');
    expect(within(shown).queryByRole('link', { name: /Download/ })).toBeNull();
  });
});

describe('more ways into the viewer', () => {
  it('opens on a double-click on a row', async () => {
    const events = showList();
    await events.dblClick(beside('Site photo'));
    expect(viewer('Site photo')).toBeDefined();
    expect(address()).toBe('/?tag=t1&document=d1&preview');
    await events.keyboard('{Escape}');
    await waitFor(() => {
      expect(address()).toBe('/?tag=t1&document=d1');
    });
    expect(details('Site photo')).toBeDefined();
  });

  it('opens once on a double-click on the row’s eye button', async () => {
    const events = showList();
    await events.dblClick(
      within(rowOf('Site photo')).getByRole('button', { name: 'Preview Site photo' }),
    );
    expect(viewer('Site photo')).toBeDefined();
    await events.keyboard('{Escape}');
    await waitFor(() => {
      expect(address()).toBe('/?tag=t1&document=d1');
    });
  });

  it('opens from the details panel’s Preview button, for a Viewer too', async () => {
    const events = showList({ canEdit: false });
    await events.click(beside('Meeting notes'));
    await events.click(within(details('Meeting notes')).getByRole('button', { name: 'Preview' }));
    expect(viewer('Meeting notes')).toBeDefined();
    expect(address()).toBe('/?tag=t1&document=d2&preview');
  });

  it('offers Preview in the details panel at View, but no Download', async () => {
    const events = showList({ items: [{ ...notes, level: 'view' }] });
    await events.click(beside('Meeting notes'));
    const panel = within(details('Meeting notes'));
    expect(panel.getByRole('button', { name: 'Preview' })).toBeDefined();
    expect(panel.queryByRole('link', { name: 'Download Meeting notes' })).toBeNull();
  });
});

describe('Info over the viewer', () => {
  it('floats the details panel over the viewer, and closing it goes back to the viewer', async () => {
    const events = showList();
    const shown = await preview(events, 'Site photo');
    const info = within(shown).getByRole('button', { name: 'Info' });
    expect(info.getAttribute('aria-pressed')).toBe('false');
    await events.click(info);
    expect(info.getAttribute('aria-pressed')).toBe('true');
    const panel = details('Site photo');
    // The viewer marks that a panel floats over it.
    expect(shown.hasAttribute('data-panel-open')).toBe(true);
    expect(within(panel).queryByRole('button', { name: 'Preview' })).toBeNull();
    await events.click(within(panel).getByRole('button', { name: 'Close details' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Details for Site photo' })).toBeNull();
    });
    expect(viewer('Site photo')).toBeDefined();
    expect(shown.hasAttribute('data-panel-open')).toBe(false);
    expect(address()).toBe('/?tag=t1&document=d1&preview');
  });

  it('closes only the panel on Esc, then the viewer', async () => {
    const events = showList();
    const shown = await preview(events, 'Site photo');
    await events.click(within(shown).getByRole('button', { name: 'Info' }));
    await events.click(within(details('Site photo')).getByRole('button', { name: 'Edit title' }));
    await events.keyboard('{Escape}');
    expect(details('Site photo')).toBeDefined();
    await events.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Details for Site photo' })).toBeNull();
    });
    expect(viewer('Site photo')).toBeDefined();
    await events.keyboard('{Escape}');
    expect(noViewer()).toBeNull();
    await waitFor(() => {
      expect(address()).toBe('/?tag=t1&document=d1');
    });
    expect(details('Site photo')).toBeDefined();
  });

  it('edits a detail in place over the viewer without closing it', async () => {
    api.edit = async (request) => {
      const { title } = (await request.json()) as { title: string };
      return Response.json({ ...photo, title });
    };
    const events = showList();
    const shown = await preview(events, 'Site photo');
    await events.click(within(shown).getByRole('button', { name: 'Info' }));
    await events.click(within(details('Site photo')).getByRole('button', { name: 'Edit title' }));
    const box = within(details('Site photo')).getByRole('textbox', { name: 'Title' });
    await events.clear(box);
    await events.type(box, 'Roof photo{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Details for Roof photo' })).toBeDefined();
    expect(viewer('Roof photo')).toBeDefined();
    // The list behind the viewer shows the edit too.
    expect(screen.getByRole('row', { name: /Roof photo/, hidden: true })).toBeDefined();
    expect(address()).toBe('/?tag=t1&document=d1&preview');
  });
});

describe('closing the viewer', () => {
  it('closes on Esc, leaving the details link and its panel', async () => {
    const events = showList();
    await preview(events, 'Site photo');
    await events.keyboard('{Escape}');
    expect(noViewer()).toBeNull();
    await waitFor(() => {
      expect(address()).toBe('/?tag=t1&document=d1');
    });
    expect(details('Site photo')).toBeDefined();
  });

  it('closes on its close button, named for Esc', async () => {
    const events = showList();
    const shown = await preview(events, 'Site photo');
    const close = within(shown).getByRole('button', { name: 'Close preview' });
    expect(close.title).toBe('Close (Esc)');
    await events.click(close);
    expect(noViewer()).toBeNull();
    await waitFor(() => {
      expect(address()).toBe('/?tag=t1&document=d1');
    });
    expect(details('Site photo')).toBeDefined();
  });

  it('closes on the browser’s Back', async () => {
    await preview(showList(), 'Site photo');
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(noViewer()).toBeNull();
    });
    expect(address()).toBe('/?tag=t1&document=d1');
    expect(details('Site photo')).toBeDefined();
  });

  it('leaves the details link when opened from a preview link', async () => {
    window.history.replaceState(null, '', '/?tag=t1&document=d1&preview');
    const events = showList({ linked: photo, preview: true });
    await events.keyboard('{Escape}');
    expect(noViewer()).toBeNull();
    expect(address()).toBe('/?tag=t1&document=d1');
    expect(details('Site photo')).toBeDefined();
  });
});

describe('the viewer’s top bar', () => {
  it('names the file and downloads the current version', async () => {
    const shown = await preview(showList(), 'Site photo');
    expect(within(shown).getByText('Site photo.jpg', { exact: false })).toBeDefined();
    expect(
      within(shown).getByRole('link', { name: 'Download Site photo' }).getAttribute('href'),
    ).toBe('/api/v1/documents/d1/download');
  });
});

describe('what the viewer shows', () => {
  it('fits a picture, and a click toggles its full size', async () => {
    const events = showList();
    const shown = await preview(events, 'Site photo');
    const picture = await within(shown).findByRole('img', { name: 'Site photo' });
    expect(picture.getAttribute('src')).toBe('blob:photo');
    expect(api.asked).toEqual(['/api/v1/documents/d1/preview']);
    await events.click(within(shown).getByRole('button', { name: 'Show full size' }));
    await events.click(within(shown).getByRole('button', { name: 'Fit to the window' }));
    expect(within(shown).getByRole('button', { name: 'Show full size' })).toBeDefined();
  });

  it('shows text with its accented letters', async () => {
    const shown = await preview(showList(), 'Meeting notes');
    expect(await within(shown).findByText(accented)).toBeDefined();
    expect(within(shown).queryByText(/Showing the first/)).toBeNull();
  });

  it('says how much of a long text it shows', async () => {
    // The api sends only the first 1 MB of a 3.2 MB file.
    const long = { ...notes, sizeBytes: Math.round(3.2 * 1024 * 1024) };
    api.previews.set('d2', () => new Response(new Uint8Array(1024 * 1024 - 1).fill(65)));
    const shown = await preview(showList({ items: [long] }), 'Meeting notes');
    expect(
      await within(shown).findByText(
        'Showing the first 1 MB of 3.2 MB. Download the file to read all of it.',
      ),
    ).toBeDefined();
  });

  it('still says “first 1 MB” when the cut drops a letter that would cross the 1 MB line', async () => {
    // The api cuts on a character boundary: a 4-byte letter starting 3 bytes before 1 MB is left out.
    const long = { ...notes, sizeBytes: Math.round(3.2 * 1024 * 1024) };
    api.previews.set('d2', () => new Response(new Uint8Array(1_048_573).fill(65)));
    const shown = await preview(showList({ items: [long] }), 'Meeting notes');
    expect(
      await within(shown).findByText(
        'Showing the first 1 MB of 3.2 MB. Download the file to read all of it.',
      ),
    ).toBeDefined();
  });

  it('shows “No preview yet” for another type, without asking the api', async () => {
    const shown = await preview(showList(), 'Contract');
    expect(within(shown).getByText('No preview yet')).toBeDefined();
    expect(
      within(shown)
        .getAllByRole('link', { name: 'Download Contract' })
        .map((link) => link.getAttribute('href')),
    ).toContain('/api/v1/documents/d3/download');
    expect(api.asked).toEqual([]);
  });

  it('shows “No preview yet” when the api says the file has none', async () => {
    api.previews.set('d1', () =>
      Response.json({ code: 'document_has_no_preview' }, { status: 409 }),
    );
    const shown = await preview(showList(), 'Site photo');
    expect(await within(shown).findByText('No preview yet')).toBeDefined();
  });

  it('warns when the file fails to load, and Try again tries again', async () => {
    api.previews.set('d1', () => Response.json({ code: 'document_file_missing' }, { status: 500 }));
    const events = showList();
    const shown = await preview(events, 'Site photo');
    expect(await within(shown).findByText('This preview couldn’t be loaded')).toBeDefined();
    expect(within(shown).getAllByRole('link', { name: 'Download Site photo' })).toHaveLength(2);
    api.previews.delete('d1');
    await events.click(within(shown).getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(api.asked).toHaveLength(2);
    });
    expect(await within(shown).findByText('This preview couldn’t be loaded')).toBeDefined();
    api.previews.set('d1', () => new Response(new Blob(['jpg'], { type: 'image/jpeg' })));
    await events.click(within(shown).getByRole('button', { name: 'Try again' }));
    expect(await within(shown).findByRole('img', { name: 'Site photo' })).toBeDefined();
  });

  it('says how long to wait when the flood limit refused the file, with Try again', async () => {
    api.previews.set('d1', () =>
      Response.json({ code: 'rate_limited' }, { status: 429, headers: { 'retry-after': '20' } }),
    );
    const shown = await preview(showList(), 'Site photo');
    expect(await within(shown).findByText('This preview couldn’t be loaded')).toBeDefined();
    expect(within(shown).getByText('Too many requests. Try again in 20 seconds.')).toBeDefined();
    expect(within(shown).getByRole('button', { name: 'Try again' })).toBeDefined();
  });
});

describe('a PDF in the viewer', () => {
  /** Scrolls the PDF's pages so their top is `top` pixels down, in a window 600px high. */
  function scrollPages(shown: HTMLElement, top: number) {
    const pages = within(shown).getByText('Drawn page 1').closest<HTMLElement>('[data-scroll]');
    if (!pages) throw new Error('no scrolling pages');
    Object.defineProperty(pages, 'clientHeight', { configurable: true, value: 600 });
    pages.scrollTop = top;
    fireEvent.scroll(pages);
  }

  it('shows every page, one after another, with a page counter that follows the scrolling', async () => {
    const shown = await preview(showList(), 'Annual report');
    expect(await within(shown).findByText('Drawn page 3')).toBeDefined();
    expect(within(shown).getByText('Drawn page 1')).toBeDefined();
    expect(within(shown).getByText('Drawn page 2')).toBeDefined();
    expect(await within(shown).findByText('Page 1 of 3')).toBeDefined();
    scrollPages(shown, 400);
    expect(within(shown).getByText('Page 2 of 3')).toBeDefined();
    scrollPages(shown, 1000);
    expect(within(shown).getByText('Page 3 of 3')).toBeDefined();
    scrollPages(shown, 0);
    expect(within(shown).getByText('Page 1 of 3')).toBeDefined();
    expect(api.asked).toEqual(['/api/v1/documents/d4/preview']);
  });

  it('shows no page counter for other files', async () => {
    const shown = await preview(showList(), 'Site photo');
    await within(shown).findByRole('img', { name: 'Site photo' });
    expect(within(shown).queryByText(/^Page \d+ of/)).toBeNull();
  });

  it('warns when the PDF can’t be drawn, and Try again tries again', async () => {
    api.previews.set('d4', () => new Response('not a pdf'));
    const events = showList();
    const shown = await preview(events, 'Annual report');
    expect(await within(shown).findByText('This preview couldn’t be loaded')).toBeDefined();
    expect(within(shown).getAllByRole('link', { name: 'Download Annual report' })).toHaveLength(2);
    expect(within(shown).queryByText(/^Page \d+ of/)).toBeNull();
    api.previews.set('d4', () => new Response('pages:2'));
    await events.click(within(shown).getByRole('button', { name: 'Try again' }));
    expect(await within(shown).findByText('Drawn page 2')).toBeDefined();
    expect(await within(shown).findByText('Page 1 of 2')).toBeDefined();
  });
});
