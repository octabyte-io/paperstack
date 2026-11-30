import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('GET /api/v1/search: paging, who may search and refused search words', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Adds `count` documents titled `Contract <n>`, one second apart, and answers their ids. */
  function addContracts(count: number): Promise<string[]> {
    return calls.addAll(
      Array.from({ length: count }, (_, n) => ({
        title: `Contract ${String(n)}`,
        createdAt: new Date(Date.UTC(2026, 9, 1, 9, 0, n)).toISOString(),
      })),
    );
  }

  /** The `400` refusing one field, with this message. */
  const refusedOn = (field: string, message?: string) => ({
    status: 400,
    body: {
      code: 'validation_failed',
      errors: [message === undefined ? { field } : { field, message }],
    },
  });

  it('puts the newest upload first, then the highest id', async () => {
    const older = await calls.add({ title: 'Contract', createdAt: '2026-10-01T09:00:00Z' });
    const newer = await calls.add({ title: 'Contract', createdAt: '2026-10-03T09:00:00Z' });
    const tied = [
      await calls.add({ title: 'Contract', createdAt: '2026-10-02T09:00:00Z' }),
      await calls.add({ title: 'Contract', createdAt: '2026-10-02T09:00:00Z' }),
    ];

    expect(await calls.find('contract')).toEqual([newer, ...tied.sort().reverse(), older]);
  });

  it('sends 50 results a page unless asked, and at most 100', async () => {
    await addContracts(120);

    expect((await calls.search('q=contract')).body.items).toHaveLength(50);
    expect((await calls.search('q=contract&limit=100')).body.items).toHaveLength(100);
    expect((await calls.search('q=contract&limit=7')).body.items).toHaveLength(7);
    expect(await calls.search('q=contract&limit=101')).toMatchObject(refusedOn('limit'));
    expect(await calls.search('q=contract&limit=0')).toMatchObject(refusedOn('limit'));
  });

  it('walks the cursor to null, showing every result exactly once', async () => {
    const ids = await addContracts(7);
    await calls.add({ title: 'Invoice' });
    const seen: string[] = [];
    let query = 'q=contract&limit=2';
    for (;;) {
      const { status, body } = await calls.search(query);
      expect(status).toBe(200);
      seen.push(...(body.items ?? []).map((item) => item.id));
      if (body.nextCursor === null) break;
      query = `q=contract&limit=2&cursor=${String(body.nextCursor)}`;
    }

    expect(seen).toEqual([...ids].reverse());
  });

  it('refuses a cursor made for other search words, or a broken one, on cursor', async () => {
    await addContracts(3);
    const { body } = await calls.search('q=contract&limit=1');
    const cursor = String(body.nextCursor);
    const tampered = `${cursor.slice(0, 10)}${cursor[10] === 'A' ? 'B' : 'A'}${cursor.slice(11)}`;
    const list = await fetch(`${harness.url}/api/v1/documents?limit=1`, {
      headers: { cookie: harness.cookie },
    });
    const { nextCursor: listCursor } = (await list.json()) as { nextCursor: string };

    for (const refused of [
      `q=contract%200&cursor=${cursor}`,
      `q=contract&cursor=${tampered}`,
      `q=contract&cursor=not-a-cursor!`,
      `q=contract&cursor=`,
      `q=contract&cursor=${listCursor}`,
    ]) {
      expect(await calls.search(refused)).toMatchObject(refusedOn('cursor'));
    }
    expect((await calls.search(`q=contract&cursor=${cursor}`)).status).toBe(200);
  });

  it('lets a Viewer search, key words too, and refuses a signed-out caller', async () => {
    const id = await calls.add({ title: 'Contract' });
    await calls.tag('Paid', [id]);
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');
    const cookie = await signIn(harness.url, viewer);

    const asViewer = await calls.search('q=contract', cookie);
    const signedOut = await calls.search('q=contract', '');

    expect(asViewer).toMatchObject({ status: 200, body: { items: [{ id }], nextCursor: null } });
    expect(await calls.search('q=tag%3Apaid', cookie)).toMatchObject({
      status: 200,
      body: { items: [{ id }] },
    });
    expect(signedOut).toMatchObject({ status: 401, body: { code: 'not_signed_in' } });
  });

  it.each([
    ['missing', ''],
    ['empty', 'q='],
    ['only spaces', 'q=%20%20%20'],
    ['only punctuation', 'q=---'],
  ])('refuses search words that are %s on q', async (_, query) => {
    expect(await calls.search(query)).toMatchObject(
      refusedOn('q', 'Type something to search for.'),
    );
  });

  it('takes at most 300 characters', async () => {
    expect(await calls.find('a'.repeat(300))).toEqual([]);
    expect(await calls.search(`q=${'a'.repeat(301)}`)).toMatchObject(
      refusedOn('q', 'Use at most 300 characters.'),
    );
  });

  it.each(['sort=newest', 'folder=top', 'tag=paid', 'field=customer'])(
    'refuses an unknown parameter (%s)',
    async (extra) => {
      expect(await calls.search(`q=contract&${extra}`)).toMatchObject({
        status: 400,
        body: { code: 'validation_failed', errors: [{ field: extra.split('=')[0] }] },
      });
    },
  );

  it('pages a search of only key words newest first, then by id, echoing the words each page', async () => {
    const ids = await addContracts(5);
    const tied = [
      await calls.add({ title: 'Contract', createdAt: '2026-10-01T09:00:02Z' }),
      await calls.add({ title: 'Invoice', createdAt: '2026-10-01T09:00:02Z' }),
    ];
    const untagged = await calls.add({ title: 'Contract' });
    await calls.tag('Paid', [...ids, ...tied]);
    const words = [
      {
        kind: 'key',
        text: 'tag:paid',
        start: 0,
        end: 8,
        negated: false,
        key: { kind: 'builtin', name: 'tag' },
      },
    ];
    const seen: string[] = [];
    let query = 'q=tag%3Apaid&limit=2';
    for (;;) {
      const { status, body } = await calls.search(query);
      expect(status).toBe(200);
      expect(body.words).toMatchObject(words);
      seen.push(...(body.items ?? []).map((item) => item.id));
      if (body.nextCursor === null) break;
      query = `q=tag%3Apaid&limit=2&cursor=${String(body.nextCursor)}`;
    }

    const [first, second, third, fourth, fifth] = ids;
    expect(seen).toEqual([
      fifth,
      fourth,
      ...[...tied, String(third)].sort().reverse(),
      second,
      first,
    ]);
    expect(seen).not.toContain(untagged);
  });

  it('refuses a cursor sent with other words or another time zone, on cursor', async () => {
    const ids = await addContracts(3);
    await calls.tag('Paid', ids);
    for (const [words, other] of [
      ['contract', 'contract tag:paid'],
      ['tag:paid', 'has:tag'],
      ['tag:paid', 'TAG:paid'],
    ] as const) {
      const first = await calls.search(`q=${encodeURIComponent(words)}&limit=1&tz=Asia/Karachi`);
      const cursor = String(first.body.nextCursor);
      const next = (query: string) => calls.search(`${query}&limit=1&cursor=${cursor}`);

      expect(await next(`q=${encodeURIComponent(other)}&tz=Asia/Karachi`)).toMatchObject(
        refusedOn('cursor'),
      );
      expect(await next(`q=${encodeURIComponent(words)}`)).toMatchObject(refusedOn('cursor'));
      expect(await next(`q=${encodeURIComponent(words)}&tz=Europe/Berlin`)).toMatchObject(
        refusedOn('cursor'),
      );
      expect((await next(`q=${encodeURIComponent(words)}&tz=Asia/Karachi`)).status).toBe(200);
    }
  });

  it('refuses a time zone that is not a known IANA zone, on tz', async () => {
    await calls.add({ title: 'Contract' });

    expect(await calls.search('q=contract&tz=Mars/Olympus')).toMatchObject(
      refusedOn('tz', 'Send a known IANA time zone, like Europe/Berlin.'),
    );
    expect((await calls.search('q=contract&tz=Asia/Karachi')).status).toBe(200);
  });
});
