// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components } from '@/lib/api/schema.gen';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { SearchResults } from './search-results';

/** The fake api behind the results: the pages it answers, by the cursor asked for, and each address asked. */
const api = vi.hoisted(() => ({ pages: new Map<string, unknown>(), asked: [] as URL[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

vi.mock('@/lib/api/client', async () => {
  const { default: create } = await import('openapi-fetch');
  return {
    createApiClient: () =>
      create<paths>({
        baseUrl: 'http://web.test',
        fetch: (request: Request) => {
          const url = new URL(request.url);
          api.asked.push(url);
          const page = api.pages.get(url.searchParams.get('cursor') ?? '');
          return Promise.resolve(
            page === undefined ? new Response(null, { status: 502 }) : Response.json(page),
          );
        },
      }),
  };
});

/** What a Viewer may do. */
const may = {
  limits: { maxSizeBytes: 1024 * 1024, allowedTypes: null },
  canEdit: false,
  canDownload: true,
  canCreateTags: false,
  canDelete: false,
};

const sara = { id: '0190a1b2-c3d4-7e5f-8a9b-000000000021', name: 'Sara Hill', deactivated: false };

function result(n: number): components['schemas']['SearchResult'] {
  const id = `0190a1b2-c3d4-7e5f-8a9b-0000000001${String(n).padStart(2, '0')}`;
  return {
    id,
    title: `Contract ${String(n)}`,
    fileName: `contract-${String(n)}.pdf`,
    description: '',
    mimeType: 'application/pdf',
    sizeBytes: 2048,
    versionNumber: 1,
    versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    thumbnailUrl: null,
    thumbnailPending: false,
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

const titles = () =>
  screen
    .getAllByRole('listitem')
    .flatMap((block) => block.querySelector('[title^="Contract"]')?.textContent ?? []);

/** The result block titled `title`. */
const blockOf = (title: string) => screen.getByRole('listitem', { name: new RegExp(title) });

/** The quoted pieces of the result titled `title`, as their text reads. */
const piecesOf = (title: string) =>
  [...blockOf(title).querySelectorAll('blockquote')].map((piece) => piece.textContent);

/** The bold parts of the quoted pieces of the result titled `title`. */
const boldPiecesOf = (title: string) =>
  [...blockOf(title).querySelectorAll('blockquote strong')].map((bold) => bold.textContent);

/**
 * Three quotes of a contract's file text, each with the word "termination" matched: one from the
 * middle, one starting the text, one ending it.
 */
const threeQuotes = [
  {
    parts: [
      { text: 'notice of ', match: false },
      { text: 'termination', match: true },
      { text: ' must be given in writing', match: false },
    ],
    cutBefore: true,
    cutAfter: true,
  },
  {
    parts: [
      { text: 'Termination', match: true },
      { text: ' fees apply after the first year', match: false },
    ],
    cutBefore: false,
    cutAfter: true,
  },
  {
    parts: [
      { text: 'upon ', match: false },
      { text: 'termination', match: true },
      { text: ' all keys are returned', match: false },
    ],
    cutBefore: true,
    cutAfter: false,
  },
];

beforeEach(() => {
  fakeScreenWidth(false);
});

afterEach(() => {
  cleanup();
  api.pages.clear();
  api.asked.length = 0;
});

/** The bold parts of the title of the row of `title`. */
const boldIn = (title: string) =>
  [...screen.getByTitle(title).querySelectorAll('strong')].map((bold) => bold.textContent);

describe('the matched words', () => {
  it('are bold in the title, in part of a word and without accents too', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="cafe contr"
        firstPage={{
          items: [{ ...result(1), title: 'Café Contract list' }],
          nextCursor: null,
          words: [],
        }}
        folders={[]}
        {...may}
      />,
    );

    expect(boldIn('Café Contract list')).toEqual(['Café', 'Contr']);
  });

  it('are bold in the normal text colour, within the name’s link to its page', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="contract"
        firstPage={{ items: [result(1)], nextCursor: null, words: [] }}
        folders={[]}
        {...may}
      />,
    );
    const bold = screen.getByTitle('Contract 1').querySelector('strong');

    expect(bold?.textContent).toBe('Contract');
    expect(bold?.className).toContain('font-bold');
    expect(bold?.className).not.toMatch(/text-|underline/);
    expect(bold?.closest('a')?.getAttribute('href')).toBe(`/documents/${result(1).id}`);
    expect(screen.getByTitle('Contract 1').className).not.toMatch(/text-accent|underline/);
  });

  it('take punctuation in the search words as a space, leaving the rest of the title normal', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="q1-REPORT"
        firstPage={{
          items: [{ ...result(1), title: 'Q1 report (final)' }],
          nextCursor: null,
          words: [],
        }}
        folders={[]}
        {...may}
      />,
    );

    expect(boldIn('Q1 report (final)')).toEqual(['Q1', 'report']);
    expect(screen.getByTitle('Q1 report (final)').textContent).toBe('Q1 report (final)');
  });

  it('bold every place a word matches, and nothing when none does', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="an"
        firstPage={{
          items: [
            { ...result(1), title: 'Banana plan' },
            { ...result(2), title: 'Lease' },
          ],
          nextCursor: null,
          words: [],
        }}
        folders={[]}
        {...may}
      />,
    );

    expect(boldIn('Banana plan')).toEqual(['anan', 'an']);
    expect(boldIn('Lease')).toEqual([]);
  });
});

describe('a result whose file text matched', () => {
  it('quotes up to 3 pieces of the text, matched words bold, with "…" where text was left out', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="termination"
        firstPage={{ items: [{ ...result(1), snippet: threeQuotes }], nextCursor: null, words: [] }}
        folders={[]}
        {...may}
      />,
    );

    expect(piecesOf('Contract 1')).toEqual([
      '… notice of termination must be given in writing …',
      'Termination fees apply after the first year …',
      '… upon termination all keys are returned',
    ]);
    expect(boldPiecesOf('Contract 1')).toEqual(['termination', 'Termination', 'termination']);
    const bold = blockOf('Contract 1').querySelector('blockquote strong');
    expect(bold?.className).toContain('font-bold');
    expect(bold?.className).not.toMatch(/text-|underline|bg-/);
    expect(screen.queryByText('Found in the name')).toBeNull();
  });

  it('quotes at most 2 pieces at phone width', () => {
    fakeScreenWidth(true);
    render(
      <SearchResults
        topLevel="delete"
        words="termination"
        firstPage={{ items: [{ ...result(1), snippet: threeQuotes }], nextCursor: null, words: [] }}
        folders={[]}
        {...may}
      />,
    );

    expect(piecesOf('Contract 1')).toEqual([
      '… notice of termination must be given in writing …',
      'Termination fees apply after the first year …',
    ]);
  });

  it('shows a piece holding <b> or <script> as letters', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="alert"
        firstPage={{
          items: [
            {
              ...result(1),
              snippet: [
                {
                  parts: [
                    { text: '<b>bold</b> and <script>', match: false },
                    { text: 'alert', match: true },
                    { text: '(1)</script>', match: false },
                  ],
                  cutBefore: true,
                  cutAfter: true,
                },
              ],
            },
          ],
          nextCursor: null,
          words: [],
        }}
        folders={[]}
        {...may}
      />,
    );

    expect(piecesOf('Contract 1')).toEqual(['… <b>bold</b> and <script>alert(1)</script> …']);
    expect(boldPiecesOf('Contract 1')).toEqual(['alert']);
    expect(blockOf('Contract 1').querySelector('script, b')).toBeNull();
  });

  it('says "Found in the file text" when the text matched past the part that is quoted', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="zeppelin"
        firstPage={{
          items: [{ ...result(1), description: 'Yearly figures', snippet: [] }],
          nextCursor: null,
          words: [],
        }}
        folders={[]}
        {...may}
      />,
    );
    const block = blockOf('Contract 1');

    expect(within(block).getByText('Found in the file text')).toBeDefined();
    expect(within(block).queryByText('Found in the name')).toBeNull();
    expect(block.querySelector('blockquote')).toBeNull();
  });
});

describe('a result found by its name or description only', () => {
  it('says "Found in the name" and shows the description, matched words bold', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="lease"
        firstPage={{
          items: [{ ...result(1), description: 'Renewal of the office lease' }],
          nextCursor: null,
          words: [],
        }}
        folders={[]}
        {...may}
      />,
    );
    const block = blockOf('Contract 1');

    expect(within(block).getByText('Found in the name')).toBeDefined();
    expect(within(block).getByText(/Renewal of the office/).textContent).toBe(
      'Renewal of the office lease',
    );
    expect(within(block).getByText('lease').tagName).toBe('STRONG');
    expect(block.querySelector('blockquote')).toBeNull();
  });

  it('says "No description" when it has none', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="contract"
        firstPage={{ items: [result(1)], nextCursor: null, words: [] }}
        folders={[]}
        {...may}
      />,
    );

    expect(within(blockOf('Contract 1')).getByText('Found in the name')).toBeDefined();
    expect(within(blockOf('Contract 1')).getByText('No description')).toBeDefined();
  });

  it('has no row menu: a right-click keeps the browser’s menu, and there is no ⋯', () => {
    render(
      <SearchResults
        topLevel="delete"
        words="contract"
        firstPage={{ items: [result(1)], nextCursor: null, words: [] }}
        folders={[]}
        {...may}
      />,
    );

    expect(fireEvent.contextMenu(blockOf('Contract 1'))).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More for Contract 1' })).toBeNull();
  });
});

describe('the results', () => {
  it('load more with Show more, asking for the same search words from the last cursor', async () => {
    api.pages.set('page-2', { items: [result(3)], nextCursor: null });
    render(
      <SearchResults
        topLevel="delete"
        words="acme contract"
        firstPage={{ items: [result(1), result(2)], nextCursor: 'page-2', words: [] }}
        folders={[]}
        {...may}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));

    expect(await screen.findByTitle('Contract 3')).toBeTruthy();
    expect(titles()).toEqual(['Contract 1', 'Contract 2', 'Contract 3']);
    expect(api.asked.map((url) => url.pathname + url.search)).toEqual([
      '/api/v1/search?q=acme%20contract&cursor=page-2',
    ]);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('load more in the time zone the first page was judged in', async () => {
    api.pages.set('page-2', { items: [result(3)], nextCursor: null, words: [] });
    render(
      <SearchResults
        topLevel="delete"
        words="after:2024"
        timeZone="Asia/Karachi"
        firstPage={{ items: [result(1)], nextCursor: 'page-2', words: [] }}
        folders={[]}
        {...may}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));

    expect(await screen.findByTitle('Contract 3')).toBeTruthy();
    expect(api.asked.map((url) => url.search)).toEqual([
      '?q=after%3A2024&cursor=page-2&tz=Asia%2FKarachi',
    ]);
  });

  it('say so when more could not be loaded, keeping Show more', async () => {
    render(
      <SearchResults
        topLevel="delete"
        words="contract"
        firstPage={{ items: [result(1)], nextCursor: 'broken', words: [] }}
        folders={[]}
        {...may}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));

    expect(await screen.findByText('More results could not be loaded. Try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
  });
});
