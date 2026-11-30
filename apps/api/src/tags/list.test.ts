import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/tags', () => {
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

  /** Puts tags with these names straight into the database for `to` (the owner unless given). */
  async function addTags(
    names: string[],
    to: { organizationId: string; userId: string } = harness.owner,
  ): Promise<string[]> {
    const rows = await harness.sql(
      `insert into tags (organization_id, name, color, created_by)
       select $1, name, 'gray', $2 from unnest($3::text[]) as name returning id::text`,
      [to.organizationId, to.userId, names],
    );
    return rows.map((row) => String(row.id));
  }

  /** Puts tag `tagId` on each of `documentIds`, straight into the database. */
  async function tag(tagId: string, documentIds: string[]): Promise<void> {
    await harness.sql(
      `insert into document_tags (document_id, tag_id) select unnest($1::uuid[]), $2`,
      [documentIds, tagId],
    );
  }

  const names = (body: { items: Record<string, unknown>[] }) => body.items.map((item) => item.name);

  it('lists each tag with its id, name, color, document count and creation time', async () => {
    const answer = await fetch(`${harness.url}/api/v1/tags`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Invoice', color: 'green' }),
    });
    const created = (await answer.json()) as Record<string, unknown>;

    expect(await list()).toEqual({ status: 200, body: { items: [created], nextCursor: null } });
  });

  it('answers an empty page when the organization has no tags', async () => {
    expect(await list()).toEqual({ status: 200, body: { items: [], nextCursor: null } });
  });

  it('orders tags by name ignoring case', async () => {
    await addTags(['banana', 'Cherry', 'apple', 'Apricot', 'BLUEBERRY']);

    expect(names((await list()).body)).toEqual([
      'apple',
      'Apricot',
      'banana',
      'BLUEBERRY',
      'Cherry',
    ]);
  });

  it('pages with the cursor, never repeating or skipping a tag', async () => {
    await addTags(['e', 'B', 'a', 'D', 'c']);

    const first = await list('?limit=2');
    const second = await list(`?limit=2&cursor=${String(first.body.nextCursor)}`);
    const third = await list(`?limit=2&cursor=${String(second.body.nextCursor)}`);

    expect([names(first.body), names(second.body), names(third.body)]).toEqual([
      ['a', 'B'],
      ['c', 'D'],
      ['e'],
    ]);
    expect(third.body.nextCursor).toBeNull();
  });

  it('refuses a cursor it did not give out', async () => {
    expect(await list('?cursor=made-up')).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'cursor' }] },
    });
  });

  it('finds tags whose name contains q, ignoring case', async () => {
    await addTags(['Invoice', 'Paid invoices', 'Receipt', 'INVOICED', 'Tax']);

    expect(names((await list('?q=nvoic')).body)).toEqual(['Invoice', 'INVOICED', 'Paid invoices']);
    expect(names((await list('?q=%20%20RECEIPT%20')).body)).toEqual(['Receipt']);
    expect(names((await list('?q=50%25')).body)).toEqual([]);
  });

  it('finds the one tag named exactly `name`, ignoring case and extra spaces', async () => {
    await addTags(['Invoice', 'Paid invoice', 'Invoices', 'Tax']);
    const other = await addOtherOrganization(harness.databaseUrl);
    await addTags(['Secret'], other);

    expect(names((await list('?name=%20INVOICE%20')).body)).toEqual(['Invoice']);
    expect(names((await list('?name=invoic')).body)).toEqual([]);
    expect(names((await list('?name=secret')).body)).toEqual([]);
  });

  it('keeps q while paging', async () => {
    await addTags(['Acme 1', 'Other', 'Acme 2', 'Acme 3']);

    const first = await list('?q=acme&limit=2');
    const second = await list(`?q=acme&limit=2&cursor=${String(first.body.nextCursor)}`);

    expect([names(first.body), names(second.body)]).toEqual([['Acme 1', 'Acme 2'], ['Acme 3']]);
  });

  it('counts only the documents in use that carry each tag, leaving out those in the trash', async () => {
    const [invoice = '', unused = ''] = await addTags(['Invoice', 'Unused']);
    const documentIds = await addDocuments(harness.databaseUrl, harness.owner, 3);
    await tag(invoice, documentIds);
    await putInTrash(harness.databaseUrl, documentIds.slice(0, 1), harness.owner, '2026-10-01');

    const { body } = await list();

    expect(body.items.map(({ id, documentCount }) => ({ id, documentCount }))).toEqual([
      { id: invoice, documentCount: 2 },
      { id: unused, documentCount: 0 },
    ]);
  });

  it('drops the tag links of a document deleted for good, keeping the tag', async () => {
    const [invoice = ''] = await addTags(['Invoice']);
    const [documentId = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await tag(invoice, [documentId]);
    await putInTrash(harness.databaseUrl, [documentId], harness.owner, '2026-10-01');

    const erased = await fetch(`${harness.url}/api/v1/trash/${documentId}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });

    expect(erased.status).toBe(204);
    expect(await harness.sql('select * from document_tags')).toEqual([]);
    expect((await list()).body.items).toMatchObject([{ name: 'Invoice', documentCount: 0 }]);
  });

  it("never shows another organization's tags, in the list or its search", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await addTags(['Invoice', 'Other secret'], other);
    await addTags(['Invoice']);

    const all = await list();
    const search = await list('?q=secret');

    expect(names(all.body)).toEqual(['Invoice']);
    expect(all.body.items[0]).toMatchObject({ documentCount: 0 });
    expect(names(search.body)).toEqual([]);
  });

  it('refuses unknown query fields', async () => {
    expect(await list('?sort=name&color=red')).toMatchObject({
      status: 400,
      body: { code: 'validation_failed' },
    });
  });
});
