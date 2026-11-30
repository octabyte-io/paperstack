import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/tags?sort=', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Lists tags as the signed-in owner, with `query` as the query string. */
  async function list(query = '') {
    const response = await fetch(`${harness.url}/api/v1/tags${query}`, {
      headers: { cookie: harness.cookie },
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        items: Record<string, unknown>[];
        nextCursor: string | null;
      },
    };
  }

  /** The tag id ending in `n`, so tests know which of two ids sorts first. */
  const idOf = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;

  /**
   * Puts tags straight into the database: each named `name`, with id {@link idOf} `n`, created at
   * `createdAt` (a Postgres timestamp) and carried by `uses` documents in use.
   */
  async function addTags(
    specs: { name: string; n: number; createdAt?: string; uses?: number }[],
  ): Promise<void> {
    for (const { name, n, createdAt = '2026-10-01T09:00:00Z', uses = 0 } of specs) {
      await harness.sql(
        `insert into tags (id, organization_id, name, color, created_by, created_at)
         values ($1, $2, $3, 'gray', $4, $5)`,
        [idOf(n), harness.owner.organizationId, name, harness.owner.userId, createdAt],
      );
      const documentIds = await addDocuments(harness.databaseUrl, harness.owner, uses);
      await harness.sql(
        `insert into document_tags (document_id, tag_id) select unnest($1::uuid[]), $2`,
        [documentIds, idOf(n)],
      );
    }
  }

  const names = (body: { items: Record<string, unknown>[] }) => body.items.map((item) => item.name);

  /** Every tag `query` lists, following the cursor page by page. */
  async function walk(query: string): Promise<unknown[][]> {
    const pages: unknown[][] = [];
    let cursor: string | null = null;
    do {
      const { status, body }: Awaited<ReturnType<typeof list>> = await list(
        `${query}${cursor === null ? '' : `&cursor=${cursor}`}`,
      );
      expect(status).toBe(200);
      pages.push(names(body));
      cursor = body.nextCursor;
    } while (cursor !== null);
    return pages;
  }

  it('sorts by name ignoring case by default and with sort=name', async () => {
    await addTags([
      { name: 'banana', n: 1 },
      { name: 'Cherry', n: 2 },
      { name: 'apple', n: 3 },
    ]);

    expect(names((await list()).body)).toEqual(['apple', 'banana', 'Cherry']);
    expect(await walk('?sort=name&limit=2')).toEqual([['apple', 'banana'], ['Cherry']]);
  });

  it('sorts by most used, highest document count first, equal counts by id', async () => {
    await addTags([
      { name: 'Once', n: 1, uses: 1 },
      { name: 'Never', n: 2 },
      { name: 'Thrice', n: 3, uses: 3 },
      { name: 'Also once', n: 4, uses: 1 },
      { name: 'Also never', n: 5 },
    ]);

    expect(await walk('?sort=most_used&limit=2')).toEqual([
      ['Thrice', 'Also once'],
      ['Once', 'Also never'],
      ['Never'],
    ]);
  });

  it('sorts newest first, by created time, equal times by id', async () => {
    await addTags([
      { name: 'Oldest', n: 1, createdAt: '2026-01-01T00:00:00Z' },
      { name: 'Newest', n: 2, createdAt: '2026-10-01T00:00:00.000002Z' },
      { name: 'Same time, lower id', n: 3, createdAt: '2026-10-01T00:00:00.000001Z' },
      { name: 'Same time, higher id', n: 4, createdAt: '2026-10-01T00:00:00.000001Z' },
    ]);

    expect(await walk('?sort=newest&limit=2')).toEqual([
      ['Newest', 'Same time, higher id'],
      ['Same time, lower id', 'Oldest'],
    ]);
  });

  it.each([
    ['name', ['Acme invoice', 'Acme receipt']],
    ['most_used', ['Acme receipt', 'Acme invoice']],
    ['newest', ['Acme invoice', 'Acme receipt']],
  ])('finds tags by q with sort=%s, and keeps q while paging', async (sort, expected) => {
    await addTags([
      { name: 'Acme receipt', n: 1, uses: 2, createdAt: '2026-01-01T00:00:00Z' },
      { name: 'Other', n: 2, uses: 5 },
      { name: 'Acme invoice', n: 3, uses: 1, createdAt: '2026-02-01T00:00:00Z' },
    ]);

    expect(await walk(`?q=acme&sort=${sort}&limit=1`)).toEqual(expected.map((name) => [name]));
  });

  it.each([
    ['name', 'most_used'],
    ['most_used', 'newest'],
    ['newest', 'name'],
  ])('refuses a cursor from sort=%s sent with sort=%s, on cursor', async (from, to) => {
    await addTags([
      { name: 'a', n: 1 },
      { name: 'b', n: 2 },
    ]);
    const first = await list(`?sort=${from}&limit=1`);

    expect(await list(`?sort=${to}&cursor=${String(first.body.nextCursor)}`)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'cursor' }] },
    });
  });

  it('refuses a cursor from another sort when sort is left to its default', async () => {
    await addTags([
      { name: 'a', n: 1 },
      { name: 'b', n: 2 },
    ]);
    const first = await list('?sort=newest&limit=1');

    expect(await list(`?cursor=${String(first.body.nextCursor)}`)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'cursor' }] },
    });
  });

  it('refuses a sort it does not know, on sort', async () => {
    expect(await list('?sort=color')).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'sort' }] },
    });
  });
});
