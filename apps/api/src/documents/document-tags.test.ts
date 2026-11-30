import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readEntriesWithEvents, recordedEntries } from '../testing/audit.js';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('PUT and DELETE /api/v1/documents/{id}/tags/{tagId}', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** Mo Diaz, a Member of the same organization. */
  let member: { cookie: string };

  beforeAll(async () => {
    harness = await startUploadHarness();
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    member = { cookie: await signIn(harness.url, person) };
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Adds (`PUT`) or removes (`DELETE`) a tag on a document as the owner (or as `cookie` says). */
  async function change(
    method: 'PUT' | 'DELETE',
    documentId: string,
    tagId: string,
    cookie = harness.cookie,
  ) {
    const response = await fetch(`${harness.url}/api/v1/documents/${documentId}/tags/${tagId}`, {
      method,
      headers: { cookie },
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  const add = (documentId: string, tagId: string, cookie?: string) =>
    change('PUT', documentId, tagId, cookie);
  const remove = (documentId: string, tagId: string, cookie?: string) =>
    change('DELETE', documentId, tagId, cookie);

  /** Reads one document as the owner. */
  async function view(id: string) {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      headers: { cookie: harness.cookie },
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Puts tags straight into the database for the owner's organization: `[name, color]` pairs. */
  async function addTags(...named: [string, string][]): Promise<string[]> {
    const rows = await harness.sql(
      `insert into tags (organization_id, name, color, created_by)
       select $1, name, color, $2 from unnest($3::text[], $4::text[]) as t(name, color)
       returning id::text`,
      [
        harness.owner.organizationId,
        harness.owner.userId,
        named.map(([name]) => name),
        named.map(([, color]) => color),
      ],
    );
    return rows.map((row) => String(row.id));
  }

  /** One document added by the owner a while ago, so any change of its updated time shows. */
  async function addOne(): Promise<string> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return String(id);
  }

  it('adds a tag and answers the whole document carrying it', async () => {
    const id = await addOne();
    const [invoice] = await addTags(['Invoice', 'green']);
    const before = (await view(id)).body;

    const answer = await add(id, String(invoice), member.cookie);

    expect(answer).toEqual({
      status: 200,
      body: {
        ...before,
        tags: [{ id: invoice, name: 'Invoice', color: 'green' }],
        level: 'delete',
      },
    });
    expect((await view(id)).body).toEqual({ ...answer.body, level: 'manage' });
  });

  it('removes a tag and answers the whole document without it', async () => {
    const id = await addOne();
    const [invoice, acme] = await addTags(['Invoice', 'green'], ['Acme', 'blue']);
    await add(id, String(invoice));
    await add(id, String(acme));

    const answer = await remove(id, String(invoice));

    expect(answer).toMatchObject({
      status: 200,
      body: { id, tags: [{ id: acme, name: 'Acme', color: 'blue' }] },
    });
    expect((await view(id)).body).toEqual(answer.body);
  });

  it('shows no tags as an empty list on every document answer', async () => {
    const id = await addOne();

    expect((await view(id)).body).toMatchObject({ tags: [] });
    const list = await fetch(`${harness.url}/api/v1/documents`, {
      headers: { cookie: harness.cookie },
    });
    expect(await list.json()).toMatchObject({ items: [{ id, tags: [] }] });
  });

  it('sorts tags by name ignoring case, in the list too', async () => {
    const id = await addOne();
    for (const tag of await addTags(['banana', 'gray'], ['Cherry', 'red'], ['apple', 'lime'])) {
      await add(id, tag);
    }

    const answer = await view(id);
    const list = await fetch(`${harness.url}/api/v1/documents`, {
      headers: { cookie: harness.cookie },
    });

    const names = (answer.body.tags as { name: string }[]).map((tag) => tag.name);
    expect(names).toEqual(['apple', 'banana', 'Cherry']);
    expect(await list.json()).toMatchObject({ items: [{ tags: answer.body.tags }] });
  });

  it('leaves the updated time and who updated alone', async () => {
    const id = await addOne();
    const [invoice] = await addTags(['Invoice', 'green']);
    const before = (await view(id)).body;

    const added = await add(id, String(invoice), member.cookie);
    const removed = await remove(id, String(invoice), member.cookie);

    for (const answer of [added, removed]) {
      expect(answer.body).toMatchObject({
        updatedAt: before.updatedAt,
        updatedBy: before.updatedBy,
      });
    }
  });

  it('answers 200 for adding a tag already there, keeping it once', async () => {
    const id = await addOne();
    const [invoice] = await addTags(['Invoice', 'green']);
    await add(id, String(invoice));

    const again = await add(id, String(invoice));

    expect(again).toMatchObject({ status: 200, body: { tags: [{ id: invoice }] } });
  });

  it("answers 200 for removing a tag that isn't there", async () => {
    const id = await addOne();
    const [invoice] = await addTags(['Invoice', 'green']);

    expect(await remove(id, String(invoice))).toMatchObject({ status: 200, body: { tags: [] } });
  });

  it.each(['01900000-0000-7000-8000-000000000000', 'not-a-tag'])(
    'answers an unknown or malformed tag %s with 404 tag_not_found',
    async (tagId) => {
      const id = await addOne();

      for (const answer of [await add(id, tagId), await remove(id, tagId)]) {
        expect(answer).toMatchObject({
          status: 404,
          body: { code: 'tag_not_found', detail: 'This tag does not exist or you cannot see it.' },
        });
      }
    },
  );

  it.each(['01900000-0000-7000-8000-000000000000', 'not-a-document'])(
    'answers an unknown or malformed document %s with 404 document_not_found',
    async (documentId) => {
      const [invoice] = await addTags(['Invoice', 'green']);

      for (const answer of [
        await add(documentId, String(invoice)),
        await remove(documentId, String(invoice)),
      ]) {
        expect(answer).toMatchObject({ status: 404, body: { code: 'document_not_found' } });
      }
    },
  );

  it('answers a document in the trash with 404 and keeps its tags for a restore', async () => {
    const id = await addOne();
    const [invoice, acme] = await addTags(['Invoice', 'green'], ['Acme', 'blue']);
    await add(id, String(invoice));
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-02-01T00:00:00Z');

    expect(await add(id, String(acme))).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
    expect(await remove(id, String(invoice))).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
    const restored = await fetch(`${harness.url}/api/v1/trash/${id}/restore`, {
      method: 'POST',
      headers: { cookie: harness.cookie },
    });
    expect(restored.status).toBe(204);
    expect((await view(id)).body).toMatchObject({
      tags: [{ id: invoice, name: 'Invoice', color: 'green' }],
    });
  });

  it('leaves documents in the trash out of the tag list document count', async () => {
    const [kept, trashed] = await addDocuments(harness.databaseUrl, harness.owner, 2);
    const [invoice] = await addTags(['Invoice', 'green']);
    await add(String(kept), String(invoice));
    await add(String(trashed), String(invoice));
    await putInTrash(harness.databaseUrl, [String(trashed)], harness.owner, '2026-02-01T00:00:00Z');

    const list = await fetch(`${harness.url}/api/v1/tags`, { headers: { cookie: harness.cookie } });

    expect(await list.json()).toMatchObject({ items: [{ id: invoice, documentCount: 1 }] });
  });

  it("removes a document's tag links when it is deleted for good, keeping the tag", async () => {
    const id = await addOne();
    const [invoice] = await addTags(['Invoice', 'green']);
    await add(id, String(invoice));
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-02-01T00:00:00Z');

    const deleted = await fetch(`${harness.url}/api/v1/trash/${id}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });

    expect(deleted.status).toBe(204);
    expect(await harness.sql('select tag_id from document_tags')).toEqual([]);
    expect(await harness.sql('select id::text from tags')).toEqual([{ id: invoice }]);
  });

  it('records a tag added and taken off, with its name, on the document', async () => {
    const id = await addOne();
    const [paid] = await addTags(['Paid', 'green']);
    const subject = { kind: 'document', id, name: 'Document 2026-01-02T03:04:05Z #1' };

    await add(id, String(paid));
    await remove(id, String(paid));

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      { activity: 'document.tag_removed', subject, details: { tag: 'Paid' } },
      { activity: 'document.tag_added', subject, details: { tag: 'Paid' } },
    ]);
  });

  it('sends document.tagged and document.untagged carrying only the tag id', async () => {
    const id = await addOne();
    const [paid = ''] = await addTags(['Paid', 'green']);

    await add(id, paid);
    await remove(id, paid);

    const [removed, added] = await readEntriesWithEvents(harness.url, harness.cookie);
    expect(added?.event).toEqual({
      kept: true,
      id: expect.any(String) as unknown,
      name: 'document.tagged',
      version: 1,
      happenedAt: added?.happenedAt,
      organizationId: harness.owner.organizationId,
      doer: { kind: 'person', userId: harness.owner.userId, pluginName: null },
      subject: { kind: 'document', id },
      auditEntryId: added?.id,
      data: { tagId: paid },
      status: 'waiting',
      savedAt: added?.happenedAt,
      finishedAt: null,
      keptUntil: null,
      handlers: [],
    });
    expect(removed?.event).toMatchObject({
      name: 'document.untagged',
      subject: { kind: 'document', id },
      auditEntryId: removed?.id,
      data: { tagId: paid },
    });
  });

  it('records nothing for a tag already on, or already off', async () => {
    const id = await addOne();
    const [paid, filed] = await addTags(['Paid', 'green'], ['Filed', 'blue']);
    await harness.sql('insert into document_tags (document_id, tag_id) values ($1, $2)', [
      id,
      paid,
    ]);

    await add(id, String(paid));
    await remove(id, String(filed));

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });
});
