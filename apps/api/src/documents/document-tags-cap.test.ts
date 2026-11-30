import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('a document holds at most 50 tags, of its own organization', () => {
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

  /** Adds (`PUT`) or removes (`DELETE`) a tag on a document as the owner. */
  async function change(method: 'PUT' | 'DELETE', documentId: string, tagId: string) {
    const response = await fetch(`${harness.url}/api/v1/documents/${documentId}/tags/${tagId}`, {
      method,
      headers: { cookie: harness.cookie },
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  const add = (documentId: string, tagId: string) => change('PUT', documentId, tagId);

  /** Puts `count` gray tags straight into the database for `to` (the owner unless given). */
  async function addTags(
    count: number,
    to: { organizationId: string; userId: string } = harness.owner,
  ): Promise<string[]> {
    const rows = await harness.sql(
      `insert into tags (organization_id, name, color, created_by)
       select $1, 'Tag ' || n, 'gray', $2 from generate_series(1, $3::int) as n
       returning id::text`,
      [to.organizationId, to.userId, count],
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

  /** How many tags the document carries, as the api answers it. */
  async function tagCount(documentId: string): Promise<number> {
    const response = await fetch(`${harness.url}/api/v1/documents/${documentId}`, {
      headers: { cookie: harness.cookie },
    });
    return ((await response.json()) as { tags: unknown[] }).tags.length;
  }

  async function addOne(): Promise<string> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    return String(id);
  }

  it('adds the 50th tag and refuses the 51st with 409 too_many_tags', async () => {
    const id = await addOne();
    const all = await addTags(51);
    await tag(id, all.slice(0, 49));

    const fiftieth = await add(id, String(all[49]));
    const fiftyFirst = await add(id, String(all[50]));

    expect(fiftieth.status).toBe(200);
    expect(fiftyFirst).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'too_many_tags',
        detail: 'A document can have at most 50 tags.',
      },
    });
    expect(await tagCount(id)).toBe(50);
  });

  it('answers 200 for re-adding a tag already there at 50', async () => {
    const id = await addOne();
    const all = await addTags(50);
    await tag(id, all);

    expect(await add(id, String(all[0]))).toMatchObject({ status: 200 });
    expect(await tagCount(id)).toBe(50);
  });

  it('lets exactly 2 of 5 adds at once onto 48 tags pass, ending with 50', async () => {
    const id = await addOne();
    const all = await addTags(53);
    await tag(id, all.slice(0, 48));

    const answers = await Promise.all(all.slice(48).map((tagId) => add(id, tagId)));

    const statuses = answers.map((answer) => answer.status).sort();
    expect(statuses).toEqual([200, 200, 409, 409, 409]);
    expect(await tagCount(id)).toBe(50);
  });

  it("answers another organization's tag with 404 tag_not_found and leaves it off", async () => {
    const id = await addOne();
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs] = await addTags(1, other);

    for (const method of ['PUT', 'DELETE'] as const) {
      expect(await change(method, id, String(theirs))).toMatchObject({
        status: 404,
        body: { code: 'tag_not_found' },
      });
    }
    expect(await tagCount(id)).toBe(0);
  });

  it("answers my tag onto another organization's document with 404 document_not_found", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs] = await addDocuments(harness.databaseUrl, other, 1);
    const [mine] = await addTags(1);

    for (const method of ['PUT', 'DELETE'] as const) {
      expect(await change(method, String(theirs), String(mine))).toMatchObject({
        status: 404,
        body: { code: 'document_not_found' },
      });
    }
    expect(await harness.sql('select tag_id from document_tags')).toEqual([]);
  });
});
