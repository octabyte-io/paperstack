import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditEntryWithEvent } from '../audit/audit-entries.schemas.js';
import { emptyAuditLog, readEntriesWithEvents } from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson } from '../testing/users.js';

type Person = Awaited<ReturnType<typeof addPerson>>;
type Event = AuditEntryWithEvent['event'];

// Every change to who has access to a folder or a document sends one `folder.access_changed` or
// `document.access_changed`: which change it was and, when one person is involved, their user id
// and level before and after. Never the list of people, a name or an email.
describe('access changes send access_changed events', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let ali: Person;
  let sara: Person;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const member = (name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', { name, email });
    ali = await member('Ali Raza', 'ali@example.com');
    sara = await member('Sara Khan', 'sara@example.com');
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  const call = (method: string, path: string, body?: unknown) =>
    callApi(harness.url, harness.cookie, method, path, body);

  /**
   * The events the entries written since the log was last emptied sent, oldest first, each
   * followed by those of the entries it started.
   */
  async function eventsSent() {
    const entries = (await readEntriesWithEvents(harness.url, harness.cookie)).reverse();
    const events: Event[] = [];
    for (const entry of entries) {
      events.push(entry.event);
      if (entry.startedCount === 0) continue;
      const started = await readEntriesWithEvents(
        harness.url,
        harness.cookie,
        `causedBy=${entry.id}`,
      );
      events.push(...started.map(({ event }) => event));
    }
    return events;
  }

  /** The data of each of `events` (none for one not sent or no longer kept). */
  const dataOf = (events: Event[]) =>
    events.map((event) => (event && 'data' in event ? event.data : undefined));

  /** Expects none of `events` to name a person or their email, or list people. */
  function expectNoPeopleIn(events: Event[]) {
    const text = JSON.stringify(events);
    for (const leak of ['Ali Raza', 'Sara Khan', 'ali@example.com', 'sara@example.com']) {
      expect(text).not.toContain(leak);
    }
    expect(text).not.toContain('"people"');
  }

  describe('on a folder', () => {
    let hr: string;

    beforeEach(async () => {
      const made = await call('POST', '/api/v1/folders', { name: 'HR', parentId: null });
      hr = (JSON.parse(made.text) as { id: string }).id;
      await emptyAuditLog(harness.databaseUrl);
    });

    const access = () => `/api/v1/folders/${hr}/access`;

    it('sends person_added with the user id and the level from empty, then level_changed and person_removed', async () => {
      expect(
        (await call('PUT', `${access()}/people/${ali.userId}`, { level: 'edit' })).status,
      ).toBe(200);
      expect(
        (await call('PUT', `${access()}/people/${ali.userId}`, { level: 'edit' })).status,
      ).toBe(200);
      expect(
        (await call('PUT', `${access()}/people/${ali.userId}`, { level: 'view' })).status,
      ).toBe(200);
      expect((await call('DELETE', `${access()}/people/${ali.userId}`)).status).toBe(200);

      const events = await eventsSent();
      expect(events).toMatchObject([
        {
          name: 'folder.access_changed',
          version: 1,
          subject: { kind: 'folder', id: hr },
          data: { change: 'person_added', userId: ali.userId, level: { from: null, to: 'edit' } },
        },
        {
          name: 'folder.access_changed',
          data: {
            change: 'level_changed',
            userId: ali.userId,
            level: { from: 'edit', to: 'view' },
          },
        },
        {
          name: 'folder.access_changed',
          data: { change: 'person_removed', userId: ali.userId, level: { from: 'view', to: null } },
        },
      ]);
      expectNoPeopleIn(events);
    });

    it('sends limited and opened with no person', async () => {
      expect((await call('PUT', `${access()}/limited`, { limited: true })).status).toBe(200);
      expect((await call('PUT', `${access()}/limited`, { limited: false })).status).toBe(200);

      expect(dataOf(await eventsSent())).toEqual([{ change: 'limited' }, { change: 'opened' }]);
    });

    it('sends its own person_removed for each person trimmed off a folder inside', async () => {
      const made = await call('POST', '/api/v1/folders', { name: 'Payroll', parentId: hr });
      const payroll = (JSON.parse(made.text) as { id: string }).id;
      await limitFolder(harness.url, harness.cookie, hr, [ali.userId, sara.userId]);
      await limitFolder(harness.url, harness.cookie, payroll, [ali.userId, sara.userId], 'upload');
      await emptyAuditLog(harness.databaseUrl);

      expect((await call('DELETE', `${access()}/people/${sara.userId}`)).status).toBe(200);

      const events = await eventsSent();
      expect(events).toHaveLength(2);
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            subject: { kind: 'folder', id: hr },
            data: {
              change: 'person_removed',
              userId: sara.userId,
              level: { from: 'delete', to: null },
            },
          }),
          expect.objectContaining({
            subject: { kind: 'folder', id: payroll },
            data: {
              change: 'person_removed',
              userId: sara.userId,
              level: { from: 'upload', to: null },
            },
          }),
        ]),
      );
      expectNoPeopleIn(events);
    });
  });

  describe('on a document', () => {
    let lease: string;

    beforeEach(async () => {
      [lease = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      await emptyAuditLog(harness.databaseUrl);
    });

    const access = () => `/api/v1/documents/${lease}/access`;

    it('sends limited with no person, then its own person_added for each starting person', async () => {
      const limit = {
        limited: true,
        people: [
          { userId: sara.userId, level: 'view' },
          { userId: ali.userId, level: 'edit' },
        ],
      };
      expect((await call('PUT', `${access()}/limited`, limit)).status).toBe(200);
      expect((await call('PUT', `${access()}/limited`, { limited: false })).status).toBe(200);

      const [limitEntry] = (await readEntriesWithEvents(harness.url, harness.cookie)).reverse();
      expect(limitEntry).toMatchObject({ activity: 'document.access_limited', startedCount: 2 });
      const started = await readEntriesWithEvents(
        harness.url,
        harness.cookie,
        `causedBy=${limitEntry?.id ?? ''}`,
      );
      expect(
        started.map(({ activity, subject, details, causedBy }) => [
          activity,
          subject.id,
          details,
          causedBy,
        ]),
      ).toEqual(
        expect.arrayContaining([
          ['document.person_added', lease, { person: 'Ali Raza', level: 'edit' }, limitEntry?.id],
          ['document.person_added', lease, { person: 'Sara Khan', level: 'view' }, limitEntry?.id],
        ]),
      );
      const events = await eventsSent();
      expect(events).toMatchObject([
        { name: 'document.access_changed', version: 1, subject: { kind: 'document', id: lease } },
        { name: 'document.access_changed', subject: { kind: 'document', id: lease } },
        { name: 'document.access_changed', subject: { kind: 'document', id: lease } },
        { name: 'document.access_changed', subject: { kind: 'document', id: lease } },
      ]);
      const [limited, ...rest] = dataOf(events);
      expect(limited).toEqual({ change: 'limited' });
      expect(rest.slice(0, 2)).toEqual(
        expect.arrayContaining([
          { change: 'person_added', userId: ali.userId, level: { from: null, to: 'edit' } },
          { change: 'person_added', userId: sara.userId, level: { from: null, to: 'view' } },
        ]),
      );
      expect(rest[2]).toEqual({ change: 'followed' });
      expectNoPeopleIn(events);
    });

    it('limiting with nobody starts nothing', async () => {
      expect((await call('PUT', `${access()}/limited`, { limited: true })).status).toBe(200);

      const [limitEntry] = await readEntriesWithEvents(harness.url, harness.cookie);
      expect(limitEntry).toMatchObject({ activity: 'document.access_limited', startedCount: 0 });
      expect(dataOf(await eventsSent())).toEqual([{ change: 'limited' }]);
    });

    it('sends person_added, level_changed and person_removed with the user id and levels', async () => {
      expect((await call('PUT', `${access()}/limited`, { limited: true })).status).toBe(200);
      await emptyAuditLog(harness.databaseUrl);

      expect(
        (await call('PUT', `${access()}/people/${ali.userId}`, { level: 'edit' })).status,
      ).toBe(200);
      expect(
        (await call('PUT', `${access()}/people/${ali.userId}`, { level: 'edit' })).status,
      ).toBe(200);
      expect(
        (await call('PUT', `${access()}/people/${ali.userId}`, { level: 'view' })).status,
      ).toBe(200);
      expect((await call('DELETE', `${access()}/people/${ali.userId}`)).status).toBe(200);

      const events = await eventsSent();
      expect(dataOf(events)).toEqual([
        { change: 'person_added', userId: ali.userId, level: { from: null, to: 'edit' } },
        { change: 'level_changed', userId: ali.userId, level: { from: 'edit', to: 'view' } },
        { change: 'person_removed', userId: ali.userId, level: { from: 'view', to: null } },
      ]);
      expectNoPeopleIn(events);
    });
  });
});
