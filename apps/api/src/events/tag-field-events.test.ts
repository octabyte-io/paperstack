import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAuditLog, readEntriesWithEvents, readEntry } from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// Sara (the Owner) keeps her tags, fields and options tidy, and a script keeps its own copy of them
// in step from the events each change sends: ids and what changed, never a starting colour or type.
describe('tags, fields and options send events', () => {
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

  /** Calls the api as Sara and answers the status and body. */
  async function call(method: string, path: string, body?: unknown) {
    const response = await fetch(`${harness.url}/api/v1${path}`, {
      method,
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : {}) as Record<string, unknown> & { id: string },
    };
  }

  /** The events the entries of `activity` sent, newest first, as subject and data. */
  async function sentBy(activity: string) {
    const entries = await readEntriesWithEvents(
      harness.url,
      harness.cookie,
      `activity=${activity}`,
    );
    return entries.map(({ event }) => {
      if (!event || !('data' in event)) return event;
      return { name: event.name, version: event.version, subject: event.subject, data: event.data };
    });
  }

  /** The data of the events the entries of `activity` sent, newest first. */
  const dataSentBy = async (activity: string) =>
    (await sentBy(activity)).map((event) => (event && 'data' in event ? event.data : event));

  const allEvents = () => harness.sql('select name, data from events order by name');

  describe('tags', () => {
    it('creating a tag sends tag.created with no data, not its colour', async () => {
      const tag = await call('POST', '/tags', { name: 'Paid', color: 'green' });

      expect(await sentBy('tag.created')).toEqual([
        { name: 'tag.created', version: 1, subject: { kind: 'tag', id: tag.body.id }, data: {} },
      ]);
    });

    it('renaming "Paid" to "Settled" sends tag.updated with only the name change', async () => {
      const tag = await call('POST', '/tags', { name: 'Paid', color: 'green' });

      await call('PATCH', `/tags/${tag.body.id}`, { name: 'Settled', color: 'green' });

      expect(await sentBy('tag.edited')).toEqual([
        {
          name: 'tag.updated',
          version: 1,
          subject: { kind: 'tag', id: tag.body.id },
          data: { changes: { name: { from: 'Paid', to: 'Settled' } } },
        },
      ]);
    });

    it('recolouring sends the colour change, and a save that changes nothing sends nothing', async () => {
      const tag = await call('POST', '/tags', { name: 'Paid', color: 'green' });

      await call('PATCH', `/tags/${tag.body.id}`, { name: 'Paid' });
      await call('PATCH', `/tags/${tag.body.id}`, { color: 'red' });

      expect(await sentBy('tag.edited')).toEqual([
        expect.objectContaining({ data: { changes: { color: { from: 'green', to: 'red' } } } }),
      ]);
    });

    it('deleting a tag used on documents sends one tag.deleted and no document events', async () => {
      const tag = await call('POST', '/tags', { name: 'Paid', color: 'green' });
      const documentIds = await addDocuments(harness.databaseUrl, harness.owner, 2);
      for (const documentId of documentIds) {
        await harness.sql('insert into document_tags (document_id, tag_id) values ($1, $2)', [
          documentId,
          tag.body.id,
        ]);
      }

      expect((await call('DELETE', `/tags/${tag.body.id}`)).status).toBe(204);

      expect(await sentBy('tag.deleted')).toEqual([
        { name: 'tag.deleted', version: 1, subject: { kind: 'tag', id: tag.body.id }, data: {} },
      ]);
      expect(await allEvents()).toEqual([
        { name: 'tag.created', data: {} },
        { name: 'tag.deleted', data: {} },
      ]);
    });
  });

  describe('fields', () => {
    it('creating and deleting a field send no starting values, not its type', async () => {
      const field = await call('POST', '/fields', { name: 'Reviewers', type: 'user' });

      await call('DELETE', `/fields/${field.body.id}`);

      const subject = { kind: 'field', id: field.body.id };
      expect(await sentBy('field.created')).toEqual([
        { name: 'field.created', version: 1, subject, data: {} },
      ]);
      expect(await sentBy('field.deleted')).toEqual([
        { name: 'field.deleted', version: 1, subject, data: {} },
      ]);
    });

    it('reordering a field sends field.updated with changes.place', async () => {
      const amount = await call('POST', '/fields', { name: 'Amount', type: 'number' });
      await call('POST', '/fields', { name: 'Vendor', type: 'text' });
      const due = await call('POST', '/fields', { name: 'Due', type: 'date' });

      await call('PATCH', `/fields/${due.body.id}`, { before: amount.body.id });

      expect(await sentBy('field.edited')).toEqual([
        {
          name: 'field.updated',
          version: 1,
          subject: { kind: 'field', id: due.body.id },
          data: { changes: { place: { from: 3, to: 1 } } },
        },
      ]);
    });

    it('renaming and allowing several people send their changes, and a no-op sends nothing', async () => {
      const reviewers = await call('POST', '/fields', { name: 'Reviewers', type: 'user' });

      await call('PATCH', `/fields/${reviewers.body.id}`, { name: 'Reviewers' });
      await call('PATCH', `/fields/${reviewers.body.id}`, { name: 'Checked by' });
      await call('PATCH', `/fields/${reviewers.body.id}`, { allowMultiple: true });

      expect(await dataSentBy('field.edited')).toEqual([
        { changes: { allowMultiple: { from: false, to: true } } },
        { changes: { name: { from: 'Reviewers', to: 'Checked by' } } },
      ]);
    });

    it('deleting a field with values on documents sends no document events', async () => {
      const amount = await call('POST', '/fields', { name: 'Amount', type: 'number' });
      const [documentId] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      const set = await call('PUT', `/documents/${documentId ?? ''}/fields/${amount.body.id}`, {
        value: '12.5',
      });
      expect(set.status).toBe(200);
      await harness.sql("delete from events where name = 'document.value_changed'");

      await call('DELETE', `/fields/${amount.body.id}`);

      expect((await allEvents()).map(({ name }) => name)).toEqual([
        'field.created',
        'field.deleted',
      ]);
    });
  });

  describe('options', () => {
    let department: string;

    beforeEach(async () => {
      department = (await call('POST', '/fields', { name: 'Department', type: 'select' })).body.id;
    });

    it('option.created carries its fieldId and no name or colour', async () => {
      const option = await call('POST', `/fields/${department}/options`, {
        name: 'Finance',
        color: 'blue',
      });

      expect(await sentBy('option.created')).toEqual([
        {
          name: 'option.created',
          version: 1,
          subject: { kind: 'option', id: option.body.id },
          data: { fieldId: department },
        },
      ]);
    });

    it('option.updated carries its fieldId and only what changed', async () => {
      const option = await call('POST', `/fields/${department}/options`, {
        name: 'Finance',
        color: 'blue',
      });

      await call('PATCH', `/fields/${department}/options/${option.body.id}`, { name: 'Finance' });
      await call('PATCH', `/fields/${department}/options/${option.body.id}`, {
        name: 'Accounts',
        color: 'pink',
      });

      expect(await sentBy('option.edited')).toEqual([
        {
          name: 'option.updated',
          version: 1,
          subject: { kind: 'option', id: option.body.id },
          data: {
            fieldId: department,
            changes: {
              name: { from: 'Finance', to: 'Accounts' },
              color: { from: 'blue', to: 'pink' },
            },
          },
        },
      ]);
    });

    it('moving an option sends option.updated with changes.place', async () => {
      const finance = await call('POST', `/fields/${department}/options`, { name: 'Finance' });
      const sales = await call('POST', `/fields/${department}/options`, { name: 'Sales' });

      await call('PATCH', `/fields/${department}/options/${sales.body.id}`, {
        before: finance.body.id,
      });

      expect(await dataSentBy('option.edited')).toEqual([
        { fieldId: department, changes: { place: { from: 2, to: 1 } } },
      ]);
    });

    it('removing an option documents have sends option.deleted with its fieldId and no document events', async () => {
      const option = await call('POST', `/fields/${department}/options`, {
        name: 'Finance',
        color: 'blue',
      });
      const [documentId] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      const set = await call('PUT', `/documents/${documentId ?? ''}/fields/${department}`, {
        value: option.body.id,
      });
      expect(set.status).toBe(200);
      await harness.sql("delete from events where name = 'document.value_changed'");

      await call('DELETE', `/fields/${department}/options/${option.body.id}`);

      expect(await sentBy('option.deleted')).toEqual([
        {
          name: 'option.deleted',
          version: 1,
          subject: { kind: 'option', id: option.body.id },
          data: { fieldId: department },
        },
      ]);
      expect((await allEvents()).map(({ name }) => name)).toEqual([
        'field.created',
        'option.created',
        'option.deleted',
      ]);
    });

    describe('deleting "Department" with its options Finance, Sales and HR', () => {
      let options: string[];

      beforeEach(async () => {
        options = [];
        for (const name of ['Finance', 'Sales', 'HR']) {
          options.push((await call('POST', `/fields/${department}/options`, { name })).body.id);
        }
      });

      /** The field delete's entry, as the audit log lists it, and the entries it started. */
      async function deleteEntries() {
        const [starter, ...others] = await readAuditLog(harness.url, harness.cookie);
        const started = await readEntriesWithEvents(
          harness.url,
          harness.cookie,
          `causedBy=${starter?.id ?? ''}`,
        );
        return { starter, others, started };
      }

      it('sends one option.deleted per option with the fieldId, each from its own entry started by the field delete', async () => {
        expect(await call('DELETE', `/fields/${department}`)).toMatchObject({ status: 204 });

        const { starter, others, started } = await deleteEntries();
        // The audit log folds the started entries under the field delete.
        expect(starter).toMatchObject({ activity: 'field.deleted', startedCount: 3 });
        expect(others.map(({ activity }) => activity)).not.toContain('option.deleted');
        expect(await sentBy('field.deleted')).toEqual([
          {
            name: 'field.deleted',
            version: 1,
            subject: { kind: 'field', id: department },
            data: {},
          },
        ]);
        expect(
          started
            .map(({ id, activity, subject, details, causedBy, event }) => ({
              activity,
              subject,
              details,
              causedBy,
              event: event &&
                'data' in event && {
                  name: event.name,
                  version: event.version,
                  subject: event.subject,
                  ownEntry: event.auditEntryId === id,
                  data: event.data,
                },
            }))
            .sort((a, b) => a.subject.name.localeCompare(b.subject.name)),
        ).toEqual(
          [
            ['Finance', options[0]],
            ['HR', options[2]],
            ['Sales', options[1]],
          ].map(([name, id]) => ({
            activity: 'option.deleted',
            subject: { kind: 'option', id, name },
            details: { field: 'Department', color: expect.any(String) as unknown },
            causedBy: starter?.id,
            event: {
              name: 'option.deleted',
              version: 1,
              subject: { kind: 'option', id },
              ownEntry: true,
              data: { fieldId: department },
            },
          })),
        );
      });

      it("an option.deleted event's auditEntryId, then causedBy, lead to the field.deleted entry", async () => {
        await call('DELETE', `/fields/${department}`);
        const [event] = await harness.sql(
          "select audit_entry_id::text from events where name = 'option.deleted' limit 1",
        );

        const entry = await readEntry(harness.url, harness.cookie, String(event?.audit_entry_id));
        const cause = await readEntry(harness.url, harness.cookie, entry.causedBy ?? '');

        expect(cause).toMatchObject({
          activity: 'field.deleted',
          subject: { kind: 'field', id: department, name: 'Department' },
          event: { name: 'field.deleted', auditEntryId: cause.id },
        });
      });

      it('sends no document.value_changed for the documents that had them', async () => {
        const [documentId] = await addDocuments(harness.databaseUrl, harness.owner, 1);
        const set = await call('PUT', `/documents/${documentId ?? ''}/fields/${department}`, {
          value: options[1],
        });
        expect(set.status).toBe(200);
        await harness.sql("delete from events where name = 'document.value_changed'");

        await call('DELETE', `/fields/${department}`);

        expect((await allEvents()).map(({ name }) => name)).not.toContain('document.value_changed');
      });
    });
  });
});
