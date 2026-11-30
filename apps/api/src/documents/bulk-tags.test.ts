import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAuditLog, readEntriesWithEvents, readEntry } from '../testing/audit.js';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('POST /api/v1/documents/tags', () => {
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

  /** Sends one bulk tag change as the Member (or as `cookie` says). */
  async function bulk(body: unknown, cookie = member.cookie) {
    const response = await fetch(`${harness.url}/api/v1/documents/tags`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Reads one document as the owner. */
  async function view(id: string): Promise<Record<string, unknown>> {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      headers: { cookie: harness.cookie },
    });
    return (await response.json()) as Record<string, unknown>;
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

  /** Puts these tags on these documents straight into the database. */
  async function tag(documentIds: string[], tagIds: string[]): Promise<void> {
    await harness.sql(
      `insert into document_tags (document_id, tag_id)
       select d, t from unnest($1::uuid[]) as d, unnest($2::uuid[]) as t`,
      [documentIds, tagIds],
    );
  }

  /** `count` documents added by the owner a while ago, so any change of their updated time shows. */
  const addSome = (count: number) =>
    addDocuments(harness.databaseUrl, harness.owner, count, '2026-01-02T03:04:05Z');

  it('adds and removes tags on every document and answers them in full, in the order sent', async () => {
    const [first = '', second = '', third = ''] = await addSome(3);
    const [invoice = '', acme = '', draft = ''] = await addTags(
      ['Invoice', 'green'],
      ['Acme', 'blue'],
      ['Draft', 'gray'],
    );
    await tag([first, second], [draft]);
    const before = await Promise.all([third, first, second].map(view));

    const answer = await bulk({
      documentIds: [third, first, second],
      add: [invoice, acme],
      remove: [draft],
    });

    const tags = [
      { id: acme, name: 'Acme', color: 'blue' },
      { id: invoice, name: 'Invoice', color: 'green' },
    ];
    expect(answer).toEqual({
      status: 200,
      body: { items: before.map((document) => ({ ...document, tags, level: 'delete' })) },
    });
    expect(await Promise.all([third, first, second].map(view))).toEqual(
      (answer.body as { items: object[] }).items.map((item) => ({ ...item, level: 'manage' })),
    );
  });

  it('drops repeated ids, answering each document once', async () => {
    const [first = '', second = ''] = await addSome(2);
    const [invoice = ''] = await addTags(['Invoice', 'green']);

    const answer = await bulk({
      documentIds: [second, first, second, first.toUpperCase()],
      add: [invoice, invoice],
    });

    expect(answer.status).toBe(200);
    const items = answer.body.items as { id: string; tags: { id: string }[] }[];
    expect(items.map(({ id, tags }) => ({ id, tags: tags.map((tag) => tag.id) }))).toEqual([
      { id: second, tags: [invoice] },
      { id: first, tags: [invoice] },
    ]);
  });

  it('answers 200 for a tag already on or already off, and shows the latest tags', async () => {
    const [id = ''] = await addSome(1);
    const [invoice = '', acme = '', other = ''] = await addTags(
      ['Invoice', 'green'],
      ['Acme', 'blue'],
      ['Other', 'red'],
    );
    await tag([id], [invoice, other]);

    const answer = await bulk({ documentIds: [id], add: [invoice], remove: [acme] });

    expect(answer).toMatchObject({
      status: 200,
      body: { items: [{ id, tags: [{ id: invoice }, { id: other }] }] },
    });
  });

  it('refuses a Viewer with 403 not_allowed before looking at any id', async () => {
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      name: 'Vi Park',
      email: 'vi@example.com',
    });
    const viewer = await signIn(harness.url, person);

    const answer = await bulk({ documentIds: ['not-a-document'], add: ['not-a-tag'] }, viewer);

    expect(answer).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
  });

  it.each([
    [
      'neither add nor remove has a tag',
      { add: [], remove: [] },
      [{ field: 'add', message: 'Send a tag to add or remove.' }],
    ],
    [
      'add and remove are left out',
      {},
      [{ field: 'add', message: 'Send a tag to add or remove.' }],
    ],
    [
      'a tag is both added and removed',
      { add: ['a', 'b'], remove: ['b'] },
      [{ field: 'remove', message: "A tag can't be both added and removed." }],
    ],
    [
      'more than 50 tags are sent',
      { add: tagIds(26), remove: tagIds(25, 26) },
      [{ field: 'remove', message: 'Send at most 50 tags in all.' }],
    ],
    [
      'more than 50 tags are added',
      { add: tagIds(51) },
      [
        { field: 'add', message: 'Send at most 50 tags.' },
        { field: 'remove', message: 'Send at most 50 tags in all.' },
      ],
    ],
  ])('answers 400 validation_failed when %s', async (_, lists, errors) => {
    const [id = ''] = await addSome(1);

    const answer = await bulk({ documentIds: [id], ...lists });

    expect(answer).toMatchObject({ status: 400, body: { code: 'validation_failed', errors } });
  });

  it('answers 400 validation_failed for no documents or more than 100', async () => {
    const [invoice = ''] = await addTags(['Invoice', 'green']);
    const ids = Array.from({ length: 101 }, (_, n) => `document-${String(n)}`);

    const none = await bulk({ documentIds: [], add: [invoice] });
    const tooMany = await bulk({ documentIds: ids, add: [invoice] });

    expect(none).toMatchObject({
      status: 400,
      body: { errors: [{ field: 'documentIds', message: 'Send at least one document.' }] },
    });
    expect(tooMany).toMatchObject({
      status: 400,
      body: { errors: [{ field: 'documentIds', message: 'Send at most 100 documents.' }] },
    });
  });

  it('counts repeated ids once before the 100-document and 50-tag limits', async () => {
    const ids = await addSome(100);
    const named = Array.from({ length: 50 }, (_, n): [string, string] => [
      `Tag ${String(n)}`,
      'gray',
    ]);
    const all = await addTags(...named);

    const answer = await bulk({
      documentIds: [...ids, ...ids.slice(0, 5).map((id) => id.toUpperCase())],
      add: [...all.slice(0, 30), all[0]?.toUpperCase()],
      remove: [...all.slice(30), ...all.slice(30)],
    });

    expect(answer.status).toBe(200);
    expect((answer.body.items as unknown[]).length).toBe(100);
  });

  it('refuses a tag both added and removed when only the case of its id differs', async () => {
    const [id = ''] = await addSome(1);
    const [invoice = ''] = await addTags(['Invoice', 'green']);

    const answer = await bulk({
      documentIds: [id],
      add: [invoice],
      remove: [invoice.toUpperCase()],
    });

    expect(answer).toMatchObject({
      status: 400,
      body: { errors: [{ field: 'remove', message: "A tag can't be both added and removed." }] },
    });
  });

  it('takes 100 documents and 50 tags in one call', async () => {
    const ids = await addSome(100);
    const named = Array.from({ length: 50 }, (_, n): [string, string] => [
      `Tag ${String(n)}`,
      'gray',
    ]);
    const all = await addTags(...named);

    const answer = await bulk({ documentIds: ids, add: all.slice(0, 30), remove: all.slice(30) });

    expect(answer.status).toBe(200);
    const items = answer.body.items as { id: string; tags: unknown[] }[];
    expect(items.map(({ id }) => id)).toEqual(ids);
    expect(items.every(({ tags }) => tags.length === 30)).toBe(true);
  });

  it('answers 404 tag_not_found listing every bad tag, changing nothing', async () => {
    const [id = ''] = await addSome(1);
    const [invoice = '', gone = '', draft = ''] = await addTags(
      ['Invoice', 'green'],
      ['Gone', 'gray'],
      ['Draft', 'gray'],
    );
    await tag([id], [draft]);
    await harness.sql('delete from tags where id = $1', [gone]);
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs = ''] = (
      await harness.sql(
        `insert into tags (organization_id, name, color, created_by)
         values ($1, 'Theirs', 'red', $2) returning id::text`,
        [other.organizationId, other.userId],
      )
    ).map((row) => String(row.id));
    const unknown = '01900000-0000-7000-8000-000000000000';
    const before = await view(id);

    const answer = await bulk({
      documentIds: [id],
      add: [invoice, unknown, 'not-a-tag', gone],
      remove: [draft, theirs],
    });

    expect(answer).toEqual({
      status: 404,
      body: {
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        code: 'tag_not_found',
        detail: 'Some of these tags do not exist or you cannot see them.',
        tagIds: [unknown, 'not-a-tag', gone, theirs],
      },
    });
    expect(await view(id)).toEqual(before);
  });

  it('answers 404 document_not_found listing every bad document, changing nothing', async () => {
    const [mine = '', trashed = ''] = await addSome(2);
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-02-01T00:00:00Z');
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs = ''] = await addDocuments(harness.databaseUrl, other, 1);
    const [invoice = ''] = await addTags(['Invoice', 'green']);
    const unknown = '01900000-0000-7000-8000-000000000000';

    const answer = await bulk({
      documentIds: [mine, unknown, trashed, 'not-a-document', theirs],
      add: [invoice],
    });

    expect(answer).toEqual({
      status: 404,
      body: {
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        code: 'document_not_found',
        detail: 'Some of these documents do not exist or you cannot see them.',
        documentIds: [unknown, trashed, 'not-a-document', theirs],
      },
    });
    expect(await harness.sql('select document_id from document_tags')).toEqual([]);
  });

  it('records one entry starting one per document per tag really changed, by one doer at one moment', async () => {
    const [first = '', second = '', third = ''] = await addSome(3);
    const [invoice = '', draft = '', acme = ''] = await addTags(
      ['Invoice', 'green'],
      ['Draft', 'gray'],
      ['Acme', 'blue'],
    );
    await tag([first], [invoice]);
    await tag([first, second], [draft]);

    await bulk({ documentIds: [first, second, third], add: [invoice], remove: [draft, acme] });

    const log = await readAuditLog(harness.url, harness.cookie);
    const starter = log.find(({ activity }) => activity === 'document.tags_changed_in_bulk');
    expect(starter).toMatchObject({
      subject: { kind: 'organization', id: harness.owner.organizationId, name: 'Acme Docs' },
      details: { added: ['Invoice'], removed: ['Draft'] },
      doer: { kind: 'person', name: 'Mo Diaz' },
      causedBy: null,
      startedCount: 4,
    });
    // The entries it started fold under it; `causedBy` lists them.
    expect(log.filter(({ causedBy }) => causedBy !== null)).toEqual([]);
    const started = await readAuditLog(
      harness.url,
      harness.cookie,
      `causedBy=${starter?.id ?? ''}`,
    );
    expect(
      started.map(({ activity, subject, details }) => [activity, subject.id, details]).sort(),
    ).toEqual(
      [
        ['document.tag_added', second, { tag: 'Invoice' }],
        ['document.tag_added', third, { tag: 'Invoice' }],
        ['document.tag_removed', first, { tag: 'Draft' }],
        ['document.tag_removed', second, { tag: 'Draft' }],
      ].sort(),
    );
    for (const entry of started) {
      expect(entry).toMatchObject({
        causedBy: starter?.id,
        startedCount: 0,
        doer: starter?.doer,
        happenedAt: starter?.happenedAt,
      });
    }
  });

  it('sends one event per started entry and none for the starting entry, each leading back to it', async () => {
    const [first = '', second = '', third = ''] = await addSome(3);
    const [invoice = '', draft = ''] = await addTags(['Invoice', 'green'], ['Draft', 'gray']);
    await tag([first], [draft]);

    await bulk({ documentIds: [first, second, third], add: [invoice], remove: [draft] });

    const [starter] = await readEntriesWithEvents(
      harness.url,
      harness.cookie,
      'activity=document.tags_changed_in_bulk',
    );
    expect(starter?.event).toBeNull();
    const events = await harness.sql(
      `select name, subject_id::text as "documentId", data, audit_entry_id::text as "entryId"
       from events`,
    );
    expect(events.map(({ name, documentId, data }) => [name, documentId, data]).sort()).toEqual(
      [
        ['document.tagged', first, { tagId: invoice }],
        ['document.tagged', second, { tagId: invoice }],
        ['document.tagged', third, { tagId: invoice }],
        ['document.untagged', first, { tagId: draft }],
      ].sort(),
    );
    // The cause is reached through the event's entry.
    for (const { entryId, documentId } of events) {
      const entry = await readEntry(harness.url, harness.cookie, String(entryId));
      expect(entry).toMatchObject({
        causedBy: starter?.id,
        subject: { kind: 'document', id: documentId },
        event: { kept: true, auditEntryId: entryId },
      });
    }
  });

  it('records no starter for a bulk change of one document', async () => {
    const [id = ''] = await addSome(1);
    const [invoice = ''] = await addTags(['Invoice', 'green']);

    await bulk({ documentIds: [id], add: [invoice] });

    expect(await readAuditLog(harness.url, harness.cookie)).toMatchObject([
      {
        activity: 'document.tag_added',
        subject: { kind: 'document', id, name: 'Document 2026-01-02T03:04:05Z #1' },
        details: { tag: 'Invoice' },
        causedBy: null,
        startedCount: 0,
      },
    ]);
  });

  it('records nothing when no tag really changes', async () => {
    const [first = '', second = ''] = await addSome(2);
    const [invoice = '', draft = ''] = await addTags(['Invoice', 'green'], ['Draft', 'gray']);
    await tag([first, second], [invoice]);

    await bulk({ documentIds: [first, second], add: [invoice], remove: [draft] });

    expect(await readAuditLog(harness.url, harness.cookie)).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });
});

/** `count` made-up tag ids, numbered from `from`. */
function tagIds(count: number, from = 0): string[] {
  return Array.from({ length: count }, (_, n) => `tag-${String(from + n)}`);
}
