import { setTimeout as wait } from 'node:timers/promises';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDocuments } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('a bulk tag change keeps every document at 50 tags at most', () => {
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

  /** Sends one bulk tag change as the owner. */
  async function bulk(body: { documentIds: string[]; add?: string[]; remove?: string[] }) {
    const response = await fetch(`${harness.url}/api/v1/documents/tags`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Puts `count` gray tags straight into the database for the owner. */
  async function addTags(count: number): Promise<string[]> {
    const rows = await harness.sql(
      `insert into tags (organization_id, name, color, created_by)
       select $1, 'Tag ' || n, 'gray', $2 from generate_series(1, $3::int) as n
       returning id::text`,
      [harness.owner.organizationId, harness.owner.userId, count],
    );
    return rows.map((row) => String(row.id));
  }

  /** Puts these tags on the document straight into the database. */
  async function tag(documentId: string, tagIds: string[]): Promise<void> {
    await harness.sql(
      `insert into document_tags (document_id, tag_id) select $1, unnest($2::uuid[])`,
      [documentId, tagIds],
    );
  }

  /** How many tags each document carries, in the order given. */
  async function tagCounts(documentIds: string[]): Promise<number[]> {
    const rows = await harness.sql(
      `select count(tag_id)::int as count
       from unnest($1::uuid[]) with ordinality as d(id, n)
       left join document_tags on document_id = d.id
       group by d.id, d.n order by d.n`,
      [documentIds],
    );
    return rows.map((row) => Number(row.count));
  }

  const addSome = (count: number) => addDocuments(harness.databaseUrl, harness.owner, count);

  it('answers 409 too_many_tags listing every document an add would push past 50, changing nothing', async () => {
    const [roomy = '', full = '', nearlyFull = ''] = await addSome(3);
    const all = await addTags(52);
    await tag(full, all.slice(0, 50));
    await tag(nearlyFull, all.slice(0, 49));

    const answer = await bulk({ documentIds: [nearlyFull, roomy, full], add: all.slice(49, 51) });

    expect(answer).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'too_many_tags',
        detail: 'A document can have at most 50 tags.',
        documentIds: [nearlyFull, full],
      },
    });
    expect(await tagCounts([roomy, full, nearlyFull])).toEqual([0, 50, 49]);
  });

  it('counts tags already there and tags taken off in the same call', async () => {
    const [id = ''] = await addSome(1);
    const all = await addTags(52);
    await tag(id, all.slice(0, 50));

    const answer = await bulk({
      documentIds: [id],
      add: [String(all[0]), String(all[50]), String(all[51])],
      remove: all.slice(1, 3),
    });

    expect(answer.status).toBe(200);
    expect(await tagCounts([id])).toEqual([50]);
  });

  it('lets one of two calls at once adding 2 tags onto 48 pass, ending with 50', async () => {
    const [id = ''] = await addSome(1);
    const all = await addTags(52);
    await tag(id, all.slice(0, 48));

    const answers = await Promise.all([
      bulk({ documentIds: [id], add: all.slice(48, 50) }),
      bulk({ documentIds: [id], add: all.slice(50, 52) }),
    ]);

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await tagCounts([id])).toEqual([50]);
  });

  it('finishes calls at once over the same documents sent in opposite orders', async () => {
    const ids = await addSome(20);
    const all = await addTags(10);
    const reversed = [...ids].reverse();

    const answers = await Promise.all(
      all.map((tagId, n) => bulk({ documentIds: n % 2 === 0 ? ids : reversed, add: [tagId] })),
    );

    expect(answers.map(({ status }) => status)).toEqual(all.map(() => 200));
    expect(await tagCounts(ids)).toEqual(ids.map(() => 10));
  });

  it('waits as long as a colleague holds a document, even with more calls queued than connections', async () => {
    const [id = ''] = await addSome(1);
    // More calls than the api's 10 database connections, so some wait for a connection too.
    const all = await addTags(12);
    const holder = new pg.Client({ connectionString: harness.databaseUrl });
    await holder.connect();
    try {
      await holder.query('begin');
      await holder.query('select id from documents where id = $1 for update', [id]);
      const answers = Promise.all(all.map((tagId) => bulk({ documentIds: [id], add: [tagId] })));
      await wait(3000);
      await holder.query('commit');

      expect((await answers).map(({ status }) => status)).toEqual(all.map(() => 200));
      expect(await tagCounts([id])).toEqual([12]);
    } finally {
      await holder.end();
    }
  });

  it('locks the documents in id order, whatever order they are sent and stored in', async () => {
    const [low = '', high = ''] = (await addSome(2)).sort();
    // Rewriting the lower id's row stores it after the higher one, so a scan meets `high` first.
    await harness.sql('update documents set title = title where id = $1', [low]);
    const [tagId = ''] = await addTags(1);
    const holder = new pg.Client({ connectionString: harness.databaseUrl });
    await holder.connect();
    try {
      await holder.query('begin');
      await holder.query('select id from documents where id = $1 for update', [high]);
      const answer = bulk({ documentIds: [high, low], add: [tagId] });
      // On a busy machine the call can take a while to reach the lock; wait until it is blocked on it.
      await vi.waitFor(
        async () => {
          const blocked = await harness.sql(
            `select pid from pg_stat_activity
             where datname = current_database() and wait_event_type = 'Lock'`,
          );
          expect(blocked.length).toBeGreaterThan(0);
        },
        { timeout: 10_000, interval: 50 },
      );

      // Waiting on `high`, the call already holds `low`, which only an id-ordered lock takes first.
      const free = await harness.sql(
        'select id from documents where id = $1 for update skip locked',
        [low],
      );
      await holder.query('commit');

      expect(free).toEqual([]);
      expect((await answer).status).toBe(200);
    } finally {
      await holder.end();
    }
  });
});
