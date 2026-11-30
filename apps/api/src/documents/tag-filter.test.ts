import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

interface Page {
  status: number;
  body: {
    items?: { id: string }[];
    nextCursor?: string | null;
    code?: string;
    tagIds?: string[];
    errors?: { field: string }[];
  };
}

describe('GET /api/v1/documents?tag=', () => {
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

  /** Puts gray tags with these names straight into the database and answers their ids. */
  async function addTags(
    names: string[],
    organization: { organizationId: string; userId: string } = harness.owner,
  ): Promise<string[]> {
    const rows = await harness.sql(
      `insert into tags (organization_id, name, color, created_by)
       select $1, name, 'gray', $2 from unnest($3::text[]) with ordinality as t(name, n)
       order by n returning id::text`,
      [organization.organizationId, organization.userId, names],
    );
    return rows.map((row) => String(row.id));
  }

  /** Adds one of the owner's documents at `createdAt` carrying these tags, and answers its id. */
  async function addTagged(tagIds: string[], createdAt = '2026-10-01T09:00:00Z'): Promise<string> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, createdAt);
    await harness.sql(
      `insert into document_tags (document_id, tag_id) select $1, unnest($2::uuid[])`,
      [id, tagIds],
    );
    return String(id);
  }

  /** Puts a folder straight into the database and answers its id. */
  async function addFolder(name: string): Promise<string> {
    const [row] = await harness.sql(
      `insert into folders (organization_id, name, created_by) values ($1, $2, $3) returning id::text`,
      [harness.owner.organizationId, name, harness.owner.userId],
    );
    return String(row?.id);
  }

  async function moveInto(folderId: string, ids: string[]): Promise<void> {
    await harness.sql(`update documents set folder_id = $1 where id = any($2::uuid[])`, [
      folderId,
      ids,
    ]);
  }

  async function list(query: string, cookie = harness.cookie): Promise<Page> {
    const response = await fetch(`${harness.url}/api/v1/documents${query}`, {
      headers: { cookie },
    });
    return { status: response.status, body: (await response.json()) as Page['body'] };
  }

  const tagQuery = (...ids: string[]) => ids.map((id) => `tag=${id}`).join('&');
  const idsOf = (page: Page) => page.body.items?.map((item) => item.id);

  it('lists only the documents that have every chosen tag', async () => {
    const [a = '', b = ''] = await addTags(['Invoice', 'Acme']);
    const onlyA = await addTagged([a], '2026-10-01T09:00:00Z');
    const onlyB = await addTagged([b], '2026-10-02T09:00:00Z');
    const both = await addTagged([a, b], '2026-10-03T09:00:00Z');
    await addTagged([], '2026-10-04T09:00:00Z');

    expect(idsOf(await list(`?${tagQuery(a)}`))).toEqual([both, onlyA]);
    expect(idsOf(await list(`?${tagQuery(b)}`))).toEqual([both, onlyB]);
    const page = await list(`?${tagQuery(a, b)}`);
    expect(page.status).toBe(200);
    expect(idsOf(page)).toEqual([both]);
  });

  it('quietly drops repeated tag ids', async () => {
    const [a = ''] = await addTags(['Invoice']);
    const tagged = await addTagged([a]);

    expect(idsOf(await list(`?${tagQuery(a, a, a)}`))).toEqual([tagged]);
  });

  it('reads tag ids in any case, counting one in two cases once', async () => {
    const ids = await addTags(Array.from({ length: 10 }, (_, n) => `Tag ${String(n)}`));
    const tagged = await addTagged(ids);
    const [first = ''] = ids;

    const page = await list(`?${tagQuery(...ids.map((id) => id.toUpperCase()), first)}`);

    expect(page.status).toBe(200);
    expect(idsOf(page)).toEqual([tagged]);
  });

  it('takes 10 tags and refuses an 11th with 400 validation_failed on tag', async () => {
    const ids = await addTags(Array.from({ length: 11 }, (_, n) => `Tag ${String(n)}`));
    const tagged = await addTagged(ids);

    expect(idsOf(await list(`?${tagQuery(...ids.slice(0, 10))}`))).toEqual([tagged]);
    const refused = await list(`?${tagQuery(...ids)}`);
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('validation_failed');
    expect(refused.body.errors?.map((error) => error.field)).toEqual(['tag']);
  });

  it('answers 404 tag_not_found naming an unknown, deleted, malformed or other organization’s tag', async () => {
    const [known = '', deleted = ''] = await addTags(['Invoice', 'Draft']);
    await harness.sql(`delete from tags where id = $1`, [deleted]);
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs = ''] = await addTags(['Invoice'], other);
    const unknown = '01900000-0000-7000-8000-000000000000';

    for (const bad of [unknown, deleted, 'not-a-tag', theirs]) {
      const page = await list(`?${tagQuery(known, bad)}`);
      expect(page.status).toBe(404);
      expect(page.body.code).toBe('tag_not_found');
      expect(page.body.tagIds).toEqual([bad]);
    }
  });

  it('pages through the matches newest first, each once', async () => {
    const [a = ''] = await addTags(['Invoice']);
    const newest = await addTagged([a], '2026-10-05T09:00:00Z');
    await addTagged([], '2026-10-04T09:00:00Z');
    const middle = await addTagged([a], '2026-10-03T09:00:00Z');
    const oldest = await addTagged([a], '2026-10-01T09:00:00Z');

    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await list(`?${tagQuery(a)}&limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      expect(page.status).toBe(200);
      seen.push(...(idsOf(page) ?? []));
      cursor = page.body.nextCursor;
    } while (cursor);

    expect(seen).toEqual([newest, middle, oldest]);
  });

  it('carries on from a cursor given out under a different filter', async () => {
    const [a = '', b = ''] = await addTags(['Invoice', 'Acme']);
    await addTagged([a], '2026-10-04T09:00:00Z');
    const newerB = await addTagged([b], '2026-10-03T09:00:00Z');
    const olderB = await addTagged([b], '2026-10-02T09:00:00Z');
    await addTagged([a], '2026-10-01T09:00:00Z');

    const first = await list(`?${tagQuery(a)}&limit=1`);
    const next = await list(`?${tagQuery(b)}&cursor=${String(first.body.nextCursor)}`);

    expect(next.status).toBe(200);
    expect(idsOf(next)).toEqual([newerB, olderB]);
  });

  it('narrows a folder, or the top, by tag too', async () => {
    const [a = ''] = await addTags(['Invoice']);
    const invoices = await addFolder('Invoices');
    const inFolder = await addTagged([a], '2026-10-03T09:00:00Z');
    const untaggedInFolder = await addTagged([], '2026-10-02T09:00:00Z');
    await moveInto(invoices, [inFolder, untaggedInFolder]);
    const atTop = await addTagged([a], '2026-10-01T09:00:00Z');

    expect(idsOf(await list(`?folder=${invoices}&${tagQuery(a)}`))).toEqual([inFolder]);
    expect(idsOf(await list(`?folder=top&${tagQuery(a)}`))).toEqual([atTop]);
  });

  it('never lists trashed documents', async () => {
    const [a = ''] = await addTags(['Invoice']);
    const kept = await addTagged([a], '2026-10-02T09:00:00Z');
    const trashed = await addTagged([a], '2026-10-01T09:00:00Z');
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-10-03T09:00:00Z');

    expect(idsOf(await list(`?${tagQuery(a)}`))).toEqual([kept]);
  });

  it('lets a Viewer filter by tag', async () => {
    const [a = ''] = await addTags(['Invoice']);
    const tagged = await addTagged([a]);
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');

    const page = await list(`?${tagQuery(a)}`, await signIn(harness.url, viewer));

    expect(page.status).toBe(200);
    expect(idsOf(page)).toEqual([tagged]);
  });
});
