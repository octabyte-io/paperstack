import { randomUUID } from 'node:crypto';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AuditRecorder, bySystem, type NewAuditEntry } from '../audit/recorder.js';
import { Database } from '../database/database.js';
import { readAuditLog, readEntry, RecorderWithEvents, recorderSending } from '../testing/audit.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { publishedSchemaAccepts } from '../testing/event-catalogue.js';
import { EventCatalogue } from './event-catalogue.js';
import { eventCatalogueFile } from './event-catalogue-file.js';
import { changesOf, eventShape } from './event-shape-parts.js';
import { EventEnvelope } from './event-shapes.js';
import { twoVersionsSent } from '../testing/two-versions-sent.js';

// What every event shares, whichever change sends it: the envelope, the checks on its data, and
// that a stored event is never rewritten. The recorder is the one way events are written, so these
// call it as a service does, inside a transaction.
describe('events', () => {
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

  /** Records `entry` by System through `recorder` (the api's own unless given). */
  const record = (entry: NewAuditEntry, recorder = harness.api.get(AuditRecorder)) =>
    harness.api
      .get(Database)
      .db.transaction((tx) => recorder.record(tx, bySystem(harness.owner.organizationId), entry));

  const renamed = (event: object) =>
    ({
      activity: 'document.edited',
      subject: { kind: 'document', id: randomUUID(), name: 'Invoice April' },
      details: { title: { from: 'Invoice March', to: 'Invoice April' } },
      event,
    }) as NewAuditEntry;

  const newestEntry = async () => {
    const [entry] = await readAuditLog(harness.url, harness.cookie, 'activity=document.edited');
    return readEntry(harness.url, harness.cookie, entry?.id ?? '');
  };

  it('names System as the doer, with no user id, for a change System makes', async () => {
    const entry = renamed({ changes: { title: { from: 'Invoice March', to: 'Invoice April' } } });
    await record(entry);

    const { event, happenedAt, id } = await newestEntry();

    expect(event).toMatchObject({
      name: 'document.updated',
      version: 1,
      happenedAt,
      doer: { kind: 'system', userId: null },
      subject: { kind: 'document', id: entry.subject.id },
      auditEntryId: id,
    });
    expect(EventEnvelope.safeParse(event).success).toBe(true);
  });

  it('refuses data over 16 KB, saving neither the entry nor the event', async () => {
    const long = 'a'.repeat(9000);

    await expect(
      record(renamed({ changes: { description: { from: long, to: `${long}b` } } })),
    ).rejects.toThrow(/16 KB/);
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=document.edited')).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('refuses a field value sent as a JSON number: numbers travel as exact decimal text', async () => {
    const valueSet = (to: unknown) =>
      ({
        activity: 'document.field_set',
        subject: { kind: 'document', id: randomUUID(), name: 'Invoice March' },
        details: { field: 'Amount', value: { from: null, to: '12.50' } },
        event: { fieldId: randomUUID(), changes: { value: { from: null, to } } },
      }) as unknown as NewAuditEntry;

    await expect(record(valueSet(12.5))).rejects.toThrow();
    expect(await harness.sql('select id from events')).toEqual([]);
    await record(valueSet('12.50'));
    expect(await harness.sql('select id from events')).toHaveLength(1);
  });

  it('refuses event data for an activity that sends no event', async () => {
    const download = {
      activity: 'document.downloaded',
      subject: { kind: 'document', id: randomUUID(), name: 'Invoice March' },
      event: { versionId: randomUUID() },
    } as unknown as NewAuditEntry;

    await expect(record(download)).rejects.toThrow(/document.downloaded sends no event/);
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('does not build an entry that leaves out the event its activity sends', () => {
    const subject = { kind: 'folder', id: randomUUID(), name: 'Contracts' } as const;
    // @ts-expect-error folder.created sends folder.created, so its entry must pass the event.
    const missing: NewAuditEntry = { activity: 'folder.created', subject };
    const silent: NewAuditEntry = {
      activity: 'document.downloaded',
      subject: { ...subject, kind: 'document' },
    };
    expect([missing, silent].map(({ activity }) => activity)).toEqual([
      'folder.created',
      'document.downloaded',
    ]);
  });

  const renamedV1 = eventShape({
    subject: 'document',
    meaning: 'A test thing was renamed.',
    data: z.strictObject({ name: z.string() }),
    example: { name: 'Invoice April' },
  });

  describe('sends the newest version that has a shape', () => {
    const renamedV2 = eventShape({
      subject: 'document',
      meaning: 'A test thing was renamed, from one name to another.',
      data: z.strictObject({ changes: changesOf({ name: z.string() }) }),
      example: { changes: { name: { from: 'Invoice March', to: 'Invoice April' } } },
    });
    const recorderWith = (...shapes: [typeof renamedV1, ...(typeof renamedV2)[]]) =>
      new RecorderWithEvents(new EventCatalogue({ 'test.renamed': shapes }), {
        'document.edited': 'test.renamed',
      });
    const savedEvents = () => harness.sql('select name, version, data from events');

    it('sends version 1 while it is the only shape', async () => {
      await record(renamed({ name: 'Invoice April' }), recorderWith(renamedV1));

      expect(await savedEvents()).toEqual([
        { name: 'test.renamed', version: 1, data: { name: 'Invoice April' } },
      ]);
    });

    it('sends version 2, checked against its shape, once a version 2 shape is written', async () => {
      const changes = { name: { from: 'Invoice March', to: 'Invoice April' } };
      await expect(
        record(renamed({ name: 'Invoice April' }), recorderWith(renamedV1, renamedV2)),
      ).rejects.toThrow();
      await record(renamed({ changes }), recorderWith(renamedV1, renamedV2));

      expect(await savedEvents()).toEqual([
        { name: 'test.renamed', version: 2, data: { changes } },
      ]);
    });
  });

  describe('sends every version still sent side by side, in one stored event', () => {
    const changes = { title: { from: 'Invoice March', to: 'Invoice April' } };

    it('stores the change once, under one id, holding each version built by its own build', async () => {
      await record(renamed({ changes }), recorderSending(twoVersionsSent()));

      expect(await harness.sql('select name, version, data, older_versions from events')).toEqual([
        {
          name: 'document.updated',
          version: 2,
          data: { changes },
          older_versions: { 1: { fields: ['title'] } },
        },
      ]);
      // The audit entry still sends exactly one event: the newest version, as the panel shows it.
      expect((await newestEntry()).event).toMatchObject({ version: 2, data: { changes } });
    });

    it('saves neither the entry nor the event when a build makes data that breaks its version’s shape', async () => {
      const broken = recorderSending(twoVersionsSent(() => ({ fields: 'title' })));

      await expect(record(renamed({ changes }), broken)).rejects.toThrow(/fields/);
      expect(await readAuditLog(harness.url, harness.cookie, 'activity=document.edited')).toEqual(
        [],
      );
      expect(await harness.sql('select id from events')).toEqual([]);
    });

    it('holds no older version while only the newest is sent', async () => {
      await record(renamed({ changes }));

      expect(await harness.sql('select version, older_versions from events')).toEqual([
        { version: 1, older_versions: {} },
      ]);
    });
  });

  it('refuses a field its shape doesn’t name, though the published catalogue schema allows it', async () => {
    const shapes = { 'test.renamed': [renamedV1] } as const;
    const recorder = new RecorderWithEvents(new EventCatalogue(shapes), {
      'document.edited': 'test.renamed',
    });
    const grown = { name: 'Invoice April', newField: 'kept by readers' };
    const published = eventCatalogueFile(new EventCatalogue(shapes), {
      'document.edited': 'test.renamed',
    });

    expect(
      publishedSchemaAccepts(published, 'test.renamed', 1, {
        ...published.events[0]?.example,
        data: grown,
      }),
    ).toBe(true);
    await expect(record(renamed(grown), recorder)).rejects.toThrow(/newField/);
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('refuses an event whose name has no shape, saving neither the entry nor the event', async () => {
    const recorder = new RecorderWithEvents(new EventCatalogue({}), {
      'document.edited': 'document.renamed',
    });

    await expect(
      record(
        renamed({ changes: { title: { from: 'Invoice March', to: 'Invoice April' } } }),
        recorder,
      ),
    ).rejects.toThrow(/document.renamed has no shape/);
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=document.edited')).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it("points a person's event at their membership, where the entry names the user", async () => {
    const recorder = new RecorderWithEvents(
      new EventCatalogue({
        'test.membership_changed': [
          eventShape({
            subject: 'membership',
            meaning: 'A test membership changed.',
            data: z.strictObject({}),
            example: {},
          }),
        ],
      }),
      { 'membership.role_changed': 'test.membership_changed' },
    );

    await record(
      {
        activity: 'membership.role_changed',
        subject: { kind: 'person', id: harness.owner.userId, name: 'Ann Lee' },
        event: {},
      } as unknown as NewAuditEntry,
      recorder,
    );

    expect(await harness.sql('select subject_kind, subject_id from events')).toEqual([
      { subject_kind: 'membership', subject_id: harness.owner.membershipId },
    ]);
    const [entry] = await readAuditLog(
      harness.url,
      harness.cookie,
      'activity=membership.role_changed',
    );
    expect(entry?.subject).toMatchObject({ kind: 'person', id: harness.owner.userId });
  });

  it('refuses an event about another kind of thing than its shape names, saving neither', async () => {
    const recorder = new RecorderWithEvents(
      new EventCatalogue({ 'test.renamed': [{ ...renamedV1, subject: 'folder' }] }),
      { 'document.edited': 'test.renamed' },
    );

    await expect(record(renamed({ name: 'Invoice April' }), recorder)).rejects.toThrow(
      /test.renamed event is about a folder, not a document/,
    );
    expect(await readAuditLog(harness.url, harness.cookie, 'activity=document.edited')).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('never rewrites a stored event; only its delivery bookkeeping changes', async () => {
    const uploaded = await harness.upload([filePart('Invoice March.pdf', realPdf(1024))]);
    await fetch(`${harness.url}/api/v1/documents/${String(uploaded.body.id)}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Invoice April' }),
    });
    const before = (await newestEntry()).event;

    for (const change of [
      `data = '{"changes": {}}'`,
      'version = 2',
      "name = 'document.moved'",
      'happened_at = now()',
      'audit_entry_id = null',
    ]) {
      await expect(harness.sql(`update events set ${change}`)).rejects.toThrow(
        /A stored event can't be rewritten/,
      );
    }
    await harness.sql('update events set read_at = now(), finished_at = now()');

    expect((await newestEntry()).event).toMatchObject({
      ...before,
      status: 'nobody_listens',
      finishedAt: expect.any(String) as unknown,
      keptUntil: expect.any(String) as unknown,
    });
  });
});
