import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLog, readEntriesWithEvents, recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { addFields, valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('PUT and DELETE /api/v1/documents/{id}/fields/{fieldId}', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof valueCalls>;
  /** Mo Diaz, a Member of the same organization. */
  let member: { userId: string; cookie: string };
  /** A Viewer of the same organization. */
  let viewerCookie: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = valueCalls(harness);
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    member = { userId: person.userId, cookie: await signIn(harness.url, person) };
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      name: 'Vi Park',
      email: 'vi@example.com',
    });
    viewerCookie = await signIn(harness.url, viewer);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** One document added by the owner a while ago, so any change of its updated time shows. */
  async function addOne(): Promise<string> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return String(id);
  }

  it('sets a text value and answers the whole document carrying it', async () => {
    const id = await addOne();
    const vendor = await calls.addField('Vendor', 'text');

    const answer = await calls.set(id, vendor, 'Acme Supplies', member.cookie);

    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({
      id,
      values: [{ fieldId: vendor, value: 'Acme Supplies' }],
    });
    expect((await calls.view(id)).body).toEqual({ ...answer.body, level: 'manage' });
  });

  /** The `400` that refuses a value, with its one message on `value`. */
  const refused = (message: string) => ({
    status: 400,
    body: expect.objectContaining({
      code: 'validation_failed',
      errors: [{ field: 'value', message }],
    }) as unknown,
  });

  describe('text rules', () => {
    it('accepts 255 characters, counted as Postgres counts them, and refuses 256', async () => {
      const id = await addOne();
      const note = await calls.addField('Note', 'text');

      const longest = await calls.set(id, note, '😀'.repeat(255));
      const tooLong = await calls.set(id, note, 'a'.repeat(256));

      expect(longest.body).toMatchObject({ values: [{ fieldId: note, value: '😀'.repeat(255) }] });
      expect(tooLong).toMatchObject(refused('Must be at most 255 characters.'));
    });

    it('refuses several lines, and line or paragraph separators', async () => {
      const id = await addOne();
      const note = await calls.addField('Note', 'text');

      expect(await calls.set(id, note, 'first\nsecond')).toMatchObject(
        refused('Must be one line of text.'),
      );
      expect(await calls.set(id, note, 'first\u2028second')).toMatchObject(
        refused('Must be one line of text.'),
      );
      expect((await calls.view(id)).body).toMatchObject({ values: [] });
    });

    it('refuses a line break or separator at the start or end instead of trimming it', async () => {
      const id = await addOne();
      const note = await calls.addField('Note', 'text');

      for (const value of [
        'Acme\n',
        '\nAcme',
        'Acme\u2029',
        '\u2028Acme',
        ' Acme\r\n ',
        '\tAcme',
      ]) {
        expect(await calls.set(id, note, value)).toMatchObject(
          refused('Must be one line of text.'),
        );
      }
      expect((await calls.view(id)).body).toMatchObject({ values: [] });
    });

    it('trims spaces at both ends and keeps inner spaces as typed', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');

      const answer = await calls.set(id, vendor, '   Acme   Supplies  ');

      expect(answer.body).toMatchObject({
        values: [{ fieldId: vendor, value: 'Acme   Supplies' }],
      });
    });

    it('clears the field when the value is empty once trimmed', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');
      await calls.set(id, vendor, 'Acme');

      const answer = await calls.set(id, vendor, '   ');

      expect(answer).toMatchObject({ status: 200, body: { values: [] } });
    });

    it('refuses a value that is not a JSON string, such as the number 12', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');

      expect(await calls.set(id, vendor, 12)).toMatchObject(refused('Must be a string.'));
    });
  });

  describe('clearing', () => {
    it('clears a value and answers the document without it', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');
      await calls.set(id, vendor, 'Acme');

      const answer = await calls.clear(id, vendor, member.cookie);

      expect(answer).toMatchObject({ status: 200, body: { id, values: [] } });
    });

    it('is fine on a field with no value, and leaves the updated time alone', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');
      const before = (await calls.view(id)).body;

      const answer = await calls.clear(id, vendor, member.cookie);

      expect(answer).toEqual({ status: 200, body: { ...before, level: 'delete' } });
    });
  });

  describe('updated time', () => {
    it('moves updated at and by when the value really changes, set or cleared', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');
      const before = (await calls.view(id)).body;

      const set = await calls.set(id, vendor, 'Acme', member.cookie);
      await harness.sql('update documents set updated_at = $2, updated_by = $3 where id = $1', [
        id,
        '2026-01-02T03:04:05Z',
        harness.owner.userId,
      ]);
      const cleared = await calls.clear(id, vendor, member.cookie);

      for (const answer of [set, cleared]) {
        expect(answer.body).toMatchObject({ updatedBy: { id: member.userId, name: 'Mo Diaz' } });
        expect(answer.body.updatedAt).not.toBe(before.updatedAt);
      }
    });

    it('stays put when setting the value already there, even with other spaces around it', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');
      const first = await calls.set(id, vendor, 'Acme');

      const again = await calls.set(id, vendor, '  Acme ', member.cookie);

      expect(again).toEqual({ status: 200, body: { ...first.body, level: 'delete' } });
    });
  });

  describe('who may and what is found', () => {
    it('refuses a Viewer before looking anything up: 403 not_allowed', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');

      const set = await calls.set(id, vendor, 'Acme', viewerCookie);
      const cleared = await calls.clear('not-an-id', 'not-an-id', viewerCookie);

      expect(set).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
      expect(cleared).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    });

    it("answers 404 field_not_found for an unknown, malformed or another organization's field", async () => {
      const id = await addOne();
      const other = await addOtherOrganization(harness.databaseUrl);
      await addFields(harness.databaseUrl, other, 1);
      const [theirs] = await harness.sql('select id::text from fields where organization_id = $1', [
        other.organizationId,
      ]);
      const fieldIds = [crypto.randomUUID(), 'not-an-id', String(theirs?.id)];

      for (const fieldId of fieldIds) {
        expect(await calls.set(id, fieldId, 'Acme')).toMatchObject({
          status: 404,
          body: { code: 'field_not_found' },
        });
        expect(await calls.clear(id, fieldId)).toMatchObject({
          status: 404,
          body: { code: 'field_not_found' },
        });
      }
    });

    it("answers 404 document_not_found for another organization's or a trashed document", async () => {
      const vendor = await calls.addField('Vendor', 'text');
      const other = await addOtherOrganization(harness.databaseUrl);
      const [theirs = ''] = await addDocuments(harness.databaseUrl, other, 1);
      const trashed = await addOne();
      await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-03-01T10:00:00Z');

      for (const id of [theirs, trashed, crypto.randomUUID(), 'not-an-id']) {
        expect(await calls.set(id, vendor, 'Acme')).toMatchObject({
          status: 404,
          body: { code: 'document_not_found' },
        });
        expect(await calls.clear(id, vendor)).toMatchObject({
          status: 404,
          body: { code: 'document_not_found' },
        });
      }
    });

    it('checks the request shape, then the document, then the field, then the value', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');
      const unknown = crypto.randomUUID();

      // A missing value: what kind of value is good is the field's to say, so only after it.
      expect(await calls.set(unknown, unknown, undefined)).toMatchObject({ status: 400 });
      expect(await calls.set(unknown, unknown, 'Acme')).toMatchObject({
        body: { code: 'document_not_found' },
      });
      expect(await calls.set(id, unknown, 'a'.repeat(256))).toMatchObject({
        body: { code: 'field_not_found' },
      });
      expect(await calls.set(id, vendor, 'a'.repeat(256))).toMatchObject({ status: 400 });
    });
  });

  /** The value changes the audit log lists, newest first: each one's activity and details. */
  const valueChanges = async () =>
    (await recordedEntries(harness.url, harness.cookie))
      .filter(({ activity }) => activity.startsWith('document.field_'))
      .map(({ activity, details }) => [activity, details]);

  describe('the audit log', () => {
    it('records a value set, changed and cleared, with the field name and before and after', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');

      await calls.set(id, vendor, 'Acme');
      await calls.set(id, vendor, 'Acme Supplies');
      await calls.clear(id, vendor);

      expect(await valueChanges()).toEqual([
        ['document.field_cleared', { field: 'Vendor', value: { from: 'Acme Supplies', to: null } }],
        ['document.field_set', { field: 'Vendor', value: { from: 'Acme', to: 'Acme Supplies' } }],
        ['document.field_set', { field: 'Vendor', value: { from: null, to: 'Acme' } }],
      ]);
      expect((await recordedEntries(harness.url, harness.cookie))[0]?.subject).toEqual({
        kind: 'document',
        id,
        name: 'Document 2026-01-02T03:04:05Z #1',
      });
    });

    it('records clearing by empty text as cleared, and values as the document answers them', async () => {
      const id = await addOne();
      const total = await calls.addField('Total', 'number');
      const due = await calls.addField('Due', 'date');
      const paid = await calls.addField('Paid', 'yes_no');

      await calls.set(id, total, '0042.50');
      await calls.set(id, total, '  ');
      await calls.set(id, due, '2026-03-12');
      await calls.set(id, paid, false);

      expect(await valueChanges()).toEqual([
        ['document.field_set', { field: 'Paid', value: { from: null, to: false } }],
        ['document.field_set', { field: 'Due', value: { from: null, to: '2026-03-12' } }],
        ['document.field_cleared', { field: 'Total', value: { from: '42.50', to: null } }],
        ['document.field_set', { field: 'Total', value: { from: null, to: '42.50' } }],
      ]);
    });

    it('sends document.value_changed with the field id and the value as { from, to }', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');

      await calls.set(id, vendor, 'Acme', member.cookie);

      const [entry] = await readEntriesWithEvents(harness.url, harness.cookie);
      expect(entry?.event).toEqual({
        kept: true,
        id: expect.any(String) as unknown,
        name: 'document.value_changed',
        version: 1,
        happenedAt: entry?.happenedAt,
        organizationId: harness.owner.organizationId,
        doer: { kind: 'person', userId: member.userId, pluginName: null },
        subject: { kind: 'document', id },
        auditEntryId: entry?.id,
        data: { fieldId: vendor, changes: { value: { from: null, to: 'Acme' } } },
        status: 'waiting',
        savedAt: entry?.happenedAt,
        finishedAt: null,
        keptUntil: null,
        handlers: [],
      });
    });

    /** The data of each value event sent, newest first. */
    async function valueEvents() {
      const entries = await readEntriesWithEvents(harness.url, harness.cookie);
      return entries
        .filter(({ activity }) => activity.startsWith('document.field_'))
        .map(({ event }) => (event && 'data' in event ? event.data : event));
    }

    /** A value set from nothing to `to`, as an event's data holds it. */
    const set = (fieldId: string, to: unknown) => ({
      fieldId,
      changes: { value: { from: null, to } },
    });

    /** A value `from` cleared, as an event's data holds it: an empty `to`. */
    const cleared = (fieldId: string, from: unknown) => ({
      fieldId,
      changes: { value: { from, to: null } },
    });

    it.each([
      ['text', ' Acme ', 'Acme'],
      ['number', '0042.50', '42.50'],
      ['date', '2026-03-12', '2026-03-12'],
      ['date_time', '2026-03-12T10:30+01:00', '2026-03-12T09:30:00.000Z'],
      ['link', 'https://acme.com/docs', 'https://acme.com/docs'],
      ['yes_no', false, false],
    ])(
      'sends a %s value set and cleared in short values, cleared as an empty to',
      async (type, sent, short) => {
        const id = await addOne();
        const field = await calls.addField('Field', type);

        await calls.set(id, field, sent);
        await calls.clear(id, field);

        expect(await valueEvents()).toEqual([cleared(field, short), set(field, short)]);
      },
    );

    it('sends user values as user ids in stored order', async () => {
      const id = await addOne();
      const reviewers = await calls.addField('Reviewers', 'user', { allowMultiple: true });

      await calls.set(id, reviewers, [member.userId, harness.owner.userId]);
      await calls.set(id, reviewers, []);

      expect(await valueEvents()).toEqual([
        cleared(reviewers, [member.userId, harness.owner.userId]),
        set(reviewers, [member.userId, harness.owner.userId]),
      ]);
    });

    it('sends a select value as the chosen option id', async () => {
      const id = await addOne();
      const status = await calls.addField('Status', 'select');
      const [open, done] = [
        await calls.addOption(status, 'Open'),
        await calls.addOption(status, 'Done'),
      ];

      await calls.set(id, status, open);
      await calls.set(id, status, done);
      await calls.clear(id, status);

      expect(await valueEvents()).toEqual([
        cleared(status, done),
        { fieldId: status, changes: { value: { from: open, to: done } } },
        set(status, open),
      ]);
    });

    it("sends a multi-select value as the option ids in the field's option order", async () => {
      const id = await addOne();
      const topics = await calls.addField('Topics', 'multi_select');
      const [tax, travel] = [
        await calls.addOption(topics, 'Tax'),
        await calls.addOption(topics, 'Travel'),
      ];

      await calls.tick('PUT', id, topics, travel);
      await calls.tick('PUT', id, topics, tax);
      await calls.tick('DELETE', id, topics, travel);
      await calls.clear(id, topics);

      expect(await valueEvents()).toEqual([
        cleared(topics, [tax]),
        { fieldId: topics, changes: { value: { from: [tax, travel], to: [tax] } } },
        { fieldId: topics, changes: { value: { from: [travel], to: [tax, travel] } } },
        set(topics, [travel]),
      ]);
    });

    it('records nothing for the value already there, clearing no value, or a refused value', async () => {
      const id = await addOne();
      const vendor = await calls.addField('Vendor', 'text');
      const total = await calls.addField('Total', 'number');
      await calls.set(id, vendor, 'Acme');
      await emptyAuditLog(harness.databaseUrl);

      await calls.set(id, vendor, ' Acme ');
      await calls.clear(id, total);
      const refusal = await calls.set(id, total, 'lots');

      expect(refusal.status).toBe(400);
      expect(await valueChanges()).toEqual([]);
      expect(await harness.sql('select id from events')).toEqual([]);
    });
  });
});
