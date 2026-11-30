import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SearchWordProblem } from '@/search-word-problems';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'viewer' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: ['documents.view', 'documents.download'],
};

/** The key the api read a word as. */
type SearchKey = NonNullable<SearchWordProblem['key']>;

/** The built-in key a word was read as. */
const builtIn = (name: Extract<SearchKey, { kind: 'builtin' }>['name']): SearchKey => ({
  kind: 'builtin',
  name,
});

/** The field a word's key was read as. */
const field = (name: string, type: Extract<SearchKey, { kind: 'field' }>['type']): SearchKey => ({
  kind: 'field',
  id: `f-${name}`,
  name,
  type,
});

const invoice = {
  id: 'd1',
  title: 'Invoice A',
  fileName: 'Invoice A.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 1,
  thumbnailUrl: null,
  thumbnailPending: false,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: { id: 'u2', name: 'Lina Park', deactivated: false },
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: { id: 'u2', name: 'Lina Park', deactivated: false },
  tags: [],
  folder: null,
  values: [],
};

/** The text of `html` (tags stripped, entities read). */
function textOf(html: string): string {
  return html
    .replace(/<!-- -->/g, '')
    .replace(/<script[^>]*>.*?<\/script>/gs, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('search words on the Results page', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `/search?q=<words>` as the signed-in person, with `cookie` added; read whole. */
  async function search(words: string, cookie = '') {
    const response = await fetch(`${web.url}/search?q=${encodeURIComponent(words)}`, {
      headers: { cookie: `${api.cookie}${cookie}` },
      redirect: 'manual',
    });
    const html = await response.text();
    return { response, html, text: textOf(html) };
  }

  /** The address the api was asked for `words` at, with `tz` when given. */
  const searchUrl = (words: string, tz?: string) =>
    `/api/v1/search?q=${encodeURIComponent(words)}${tz === undefined ? '' : `&tz=${encodeURIComponent(tz)}`}`;

  /** Makes the search for `words` answer `items`, every word understood as a key word. */
  const answerResults = (
    words: string,
    items: object[],
    tz?: string,
    understood: object[] = [],
  ) => {
    api.answer(searchUrl(words, tz), {
      status: 200,
      body: JSON.stringify({ items, nextCursor: null, words: understood }),
    });
  };

  /** Makes the search for `words` answer that `problems` weren't understood. */
  const answerProblems = (words: string, problems: SearchWordProblem[]) => {
    api.answer(searchUrl(words), {
      status: 400,
      body: JSON.stringify({
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'Some search words were not understood.',
        code: 'search_words_not_understood',
        problems,
      }),
    });
  };

  /** The problem the api lists for `word` within `words`. */
  const problemIn = (
    words: string,
    word: string,
    kind: SearchWordProblem['kind'],
    more: Partial<SearchWordProblem> = {},
  ): SearchWordProblem => {
    const start = words.indexOf(word);
    return { word, start, end: start + word.length, kind, ...more };
  };

  const searchesAsked = () => api.received.filter(({ url }) => url.startsWith('/api/v1/search'));

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null, topDocumentCount: 0 }),
    });
    api.answer('/api/v1/uploads/limits', {
      status: 200,
      body: JSON.stringify({ maxSizeBytes: 1024, allowedTypes: [] }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  beforeEach(() => {
    api.answerMe(jane);
  });

  it.each<[string, string, SearchWordProblem['kind'], Partial<SearchWordProblem>, string[]]>([
    [
      'invoice custmer:acme',
      'custmer:acme',
      'unknown_key',
      { suggestion: 'customer:acme' },
      [
        'There’s no search key or field called “custmer”.',
        'Did you mean customer:acme ?',
        'To search for the text itself, put it in quotes.',
      ],
    ],
    [
      'has:colour',
      'has:colour',
      'unknown_key',
      { key: builtIn('has') },
      ['There’s no search key or field called “colour”.'],
    ],
    ['tag:xyz', 'tag:xyz', 'unknown_value', { key: builtIn('tag') }, ['No tag called “xyz”.']],
    [
      '-tag:pais',
      '-tag:pais',
      'unknown_value',
      { key: builtIn('tag'), suggestion: '-tag:paid' },
      ['No tag called “pais”.', 'Did you mean -tag:paid ?'],
    ],
    [
      'tag:paid,xyz',
      'tag:paid,xyz',
      'unknown_value',
      { key: builtIn('tag') },
      ['At least one of “paid”, “xyz” isn’t a tag.'],
    ],
    [
      'by:me,"Sara Kahn"',
      'by:me,"Sara Kahn"',
      'unknown_value',
      { key: builtIn('by'), suggestion: 'by:me,"Sara Khan"' },
      [
        'At least one of “me”, “Sara Kahn” isn’t a person here.',
        'Did you mean by:me,"Sara Khan" ?',
      ],
    ],
    [
      'type:pfd',
      'type:pfd',
      'unknown_value',
      { key: builtIn('type') },
      ['No file type called “pfd”. Try pdf, word, excel, jpg, png or image.'],
    ],
    [
      'by:nobody',
      'by:nobody',
      'unknown_value',
      { key: builtIn('by') },
      ['No person called “nobody”.'],
    ],
    [
      'owner:nobody',
      'owner:nobody',
      'unknown_value',
      { key: field('Owner', 'user') },
      ['No person called “nobody”.'],
    ],
    [
      'stage:shut',
      'stage:shut',
      'unknown_value',
      { key: field('Stage', 'select') },
      ['No option of Stage called “shut”.'],
    ],
    [
      'after:yesterday',
      'after:yesterday',
      'wrong_value',
      { key: builtIn('after') },
      ['Write dates as 2024-01-15, 2024-01 or 2024.'],
    ],
    [
      'due:15/01/2024',
      'due:15/01/2024',
      'wrong_value',
      { key: field('Due', 'date') },
      ['Write dates as 2024-01-15, 2024-01 or 2024, and a range as 2024-01..2024-03.'],
    ],
    [
      'amount:lots',
      'amount:lots',
      'wrong_value',
      { key: field('Amount', 'number') },
      ['Amount takes a number, like amount:>500 or amount:100..500.'],
    ],
    [
      'paid:maybe',
      'paid:maybe',
      'wrong_value',
      { key: field('Paid', 'yes_no') },
      ['Paid takes yes or no, like paid:yes.'],
    ],
    [
      'stage:>open',
      'stage:>open',
      'wrong_value',
      { key: field('Stage', 'select'), example: 'Open' },
      ['Stage takes an option’s name, like stage:Open.'],
    ],
    [
      'stage:>open',
      'stage:>open',
      'wrong_value',
      { key: field('Stage', 'multi_select'), example: 'On hold' },
      ['Stage takes an option’s name, like stage:"On hold".'],
    ],
    [
      'customer:>acme',
      'customer:>acme',
      'wrong_value',
      { key: field('Customer', 'text') },
      ['Customer takes text, like customer:acme or customer:=acme.'],
    ],
    [
      'owner:>me',
      'owner:>me',
      'wrong_value',
      { key: field('Owner', 'user') },
      ['Owner takes me, an email or a whole name, like owner:me.'],
    ],
    [
      'tag:>paid',
      'tag:>paid',
      'wrong_value',
      { key: builtIn('tag') },
      ['tag: takes a tag’s name, like tag:paid.'],
    ],
    [
      'TAG:"a b",>',
      'TAG:"a b",>',
      'wrong_value',
      { key: builtIn('tag') },
      ['TAG: takes a tag’s name, like TAG:paid.'],
    ],
    ['invoice customer:', 'customer:', 'missing_value', {}, ['Write a value after customer:']],
    [
      'type:contract',
      'type:contract',
      'builtin_key_wins',
      { key: builtIn('type'), suggestion: '"Type":contract' },
      [
        'type: is the file type; for your field write "Type":contract',
        'Did you mean "Type":contract ?',
      ],
    ],
    [
      'by:sara',
      'by:sara',
      'several_people',
      { key: builtIn('by'), choices: ['by:sara@acme.com', 'by:sara.k@acme.com'] },
      ['Several people are called “sara”. Pick one: by:sara@acme.com by:sara.k@acme.com'],
    ],
    [
      'tag:a tag:b',
      'tag:b',
      'too_many_words',
      { cap: { words: 'key', most: 10, count: 12 } },
      ['Use at most 10 key words; you have 12.'],
    ],
  ])('for %s, says: %s %s', async (words, word, kind, more, sentences) => {
    answerProblems(words, [problemIn(words, word, kind, more)]);
    const { text } = await search(words);

    expect(text).toContain(
      `1 word wasn’t understood, so nothing was searched ${word} ${sentences.join(' ')}`,
    );
  });

  it('lists every word not understood, in the order typed, and no results', async () => {
    const words = 'custmer:acme invoice tag:xyz amount:lots';
    answerProblems(words, [
      problemIn(words, 'custmer:acme', 'unknown_key', { suggestion: 'customer:acme' }),
      problemIn(words, 'tag:xyz', 'unknown_value', { key: builtIn('tag') }),
      problemIn(words, 'amount:lots', 'wrong_value', { key: field('Amount', 'number') }),
    ]);
    const { html, text } = await search(words);
    const listed = ['custmer:acme', 'tag:xyz', 'amount:lots'].map((word) =>
      text.indexOf(`${word} `),
    );

    expect(text).toContain('3 words weren’t understood, so nothing was searched');
    expect(listed.every((at) => at > -1)).toBe(true);
    expect(listed).toEqual([...listed].sort((a, b) => a - b));
    expect(html).not.toContain('role="row"');
    expect(text).not.toContain('No documents match');
  });

  it('shows the other mistake once one of two is fixed', async () => {
    const words = 'customer:acme -tag:pais';
    answerProblems(words, [
      problemIn(words, '-tag:pais', 'unknown_value', {
        key: builtIn('tag'),
        suggestion: '-tag:paid',
      }),
    ]);
    const { text } = await search(words);

    expect(text).toContain('1 word wasn’t understood');
    expect(text).toContain('-tag:pais No tag called “pais”.');
    expect(text).not.toContain('custmer');
  });

  it('says calmly that nothing matches when only key words were typed', async () => {
    answerResults('tag:paid', []);
    const { html, text } = await search('tag:paid');

    expect(text).toContain('No documents match these search words.');
    expect(text).toContain('Try fewer words, or check the spelling of names.');
    expect(text).not.toContain('understood');
    expect(html).not.toContain('role="alert"');
  });

  it('says the same when free words match nothing', async () => {
    answerResults('zebra', []);
    const { text } = await search('zebra');

    expect(text).toContain('No documents match these search words.');
  });

  it('still shows the api’s message when it refuses the words themselves', async () => {
    const words = 'x'.repeat(301);
    api.answer(searchUrl(words), {
      status: 400,
      body: JSON.stringify({
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'The request is not valid.',
        code: 'validation_failed',
        errors: [{ field: 'q', message: 'Use at most 300 characters.' }],
      }),
    });
    const { text } = await search(words);

    expect(text).toContain('Use at most 300 characters.');
    expect(text).not.toContain('understood');
  });

  it('keeps the words exactly as typed in the address, the box and the api call', async () => {
    const words =
      'naïve "say \\"hi\\"" customer:"Acme, Inc" -tag:paid amount:>=100 on:2024-01..2024-03 x:*..5 #1 R&D a+b 東京';
    answerResults(words, [invoice]);
    const { text, html } = await search(words);

    expect(searchesAsked().at(-1)?.url).toBe(searchUrl(words));
    expect(new URL(`http://web/search?q=${encodeURIComponent(words)}`).searchParams.get('q')).toBe(
      words,
    );
    expect(text).toContain(`Documents matching “${words}”`);
    const box = /<input[^>]*type="search"[^>]*>/.exec(html)?.[0] ?? '';
    expect(textOf(/value="([^"]*)"/.exec(box)?.[1] ?? '')).toBe(words);
  });

  it('sends the viewer’s time zone with the search, never in the address', async () => {
    answerResults('tag:paid', [invoice], 'Asia/Karachi');
    const { response, html } = await search('tag:paid', '; paperstack_tz=Asia%2FKarachi');

    expect(response.status).toBe(200);
    expect(searchesAsked().at(-1)?.url).toBe(searchUrl('tag:paid', 'Asia/Karachi'));
    expect(html).toContain('data-document="d1"');
    expect(html).not.toMatch(/search\?q=[^"]*tz=/);
  });
});
