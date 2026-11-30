import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ActivityName } from '../audit/activities.js';
import { eventOfActivity } from '../events/activity-events.js';
import type { RunningWorker } from '../start-worker.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { emptyAuditLog } from '../testing/audit.js';
import {
  addWaitingExport,
  asCookie,
  type Caller,
  cancelExport,
  cancelWhileBuilding,
  deleteExport,
  downloadExport,
  getExport,
  startFolderExport,
  waitForExport,
} from '../testing/exports.js';
import { callApi } from '../testing/folder-access.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, type Person, signIn } from '../testing/users.js';
import { WatchedStorage } from '../testing/watched-storage.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

describe('cancelling and deleting an export', () => {
  let harness: Harness;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let folderId: string;
  let mo: Person & { cookie: string };
  let admin: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({ ...harness, storage });
    const folder = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Invoices 2026',
      parentId: null,
    });
    folderId = (JSON.parse(folder.text) as { id: string }).id;
    for (const size of [2001, 2002, 2003]) {
      await harness.upload(
        [filePart(`Invoice ${String(size)}.pdf`, realPdf(size))],
        `?folder=${folderId}`,
      );
    }
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    mo = { ...person, cookie: await signIn(harness.url, person) };
    admin = await signIn(
      harness.url,
      await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
        email: 'ada@example.com',
      }),
    );
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /** Starts an export of Invoices 2026 as `caller` and waits until it is built. */
  async function built(caller: Caller) {
    const started = await startFolderExport(harness.url, caller, folderId);
    return waitForExport(harness.url, caller, String(started.body.id));
  }

  /** What stored export files and half-written uploads are in local storage now. */
  const exportFiles = async () => [
    ...(await readdir(join(harness.storageFolder, 'exports', harness.owner.organizationId)).catch(
      () => [],
    )),
    ...(await readdir(join(harness.storageFolder, '.tmp')).catch(() => [])),
  ];

  /**
   * The export entries written, oldest first. The worker's own entries (a version's text read
   * meanwhile) are left out: they come whenever it gets to them.
   */
  const entries = () =>
    harness.sql(
      "select activity, subject_kind, subject_id::text, details from audit_entries where activity like 'export.%' order by happened_at, activity",
    );

  it('stops a running export between documents, deletes its half-built file and records export.cancelled', async () => {
    await emptyAuditLog(harness.databaseUrl);

    const { id, cancelled, bytesSent } = await cancelWhileBuilding(
      harness.url,
      asCookie(mo.cookie),
      storage,
      async () =>
        String((await startFolderExport(harness.url, asCookie(mo.cookie), folderId)).body.id),
    );

    expect(cancelled).toMatchObject({ status: 200, body: { id, state: 'cancelled' } });
    // It stopped after the first document (2001 bytes), before the second (2002) was written.
    expect(bytesSent).toBeGreaterThan(2001);
    expect(bytesSent).toBeLessThan(2001 + 2002);
    expect(await exportFiles()).toEqual([]);
    expect((await getExport(harness.url, asCookie(mo.cookie), id)).body).toMatchObject({
      state: 'cancelled',
      problem: null,
      finishedAt: expect.any(String) as unknown,
    });
    expect((await entries()).map(({ activity }) => activity)).toEqual([
      'export.started',
      'export.cancelled',
    ]);
    expect((await entries())[1]).toEqual({
      activity: 'export.cancelled',
      subject_kind: 'organization',
      subject_id: harness.owner.organizationId,
      details: { export: id },
    });
  });

  it('cancels a waiting export at once', async () => {
    const id = await addWaitingExport(harness, mo);

    const cancelled = await cancelExport(harness.url, asCookie(mo.cookie), id);
    const again = await cancelExport(harness.url, asCookie(mo.cookie), id);

    expect(cancelled).toMatchObject({ status: 200, body: { state: 'cancelled' } });
    expect(again).toMatchObject({ status: 409, body: { code: 'export_not_live' } });
  });

  it('deletes a ready export, its file at once, and records export.deleted', async () => {
    const ready = await built(asCookie(mo.cookie));
    await emptyAuditLog(harness.databaseUrl);

    const deleted = await deleteExport(harness.url, asCookie(mo.cookie), ready.id);

    expect(deleted.status).toBe(204);
    expect(await exportFiles()).toEqual([]);
    expect((await getExport(harness.url, asCookie(mo.cookie), ready.id)).status).toBe(404);
    expect((await downloadExport(harness.url, asCookie(mo.cookie), ready.id)).status).toBe(404);
    expect(await entries()).toEqual([
      {
        activity: 'export.deleted',
        subject_kind: 'organization',
        subject_id: harness.owner.organizationId,
        details: { export: ready.id },
      },
    ]);
  });

  it('refuses to cancel a ready export or delete a live one', async () => {
    const ready = await built(asCookie(mo.cookie));
    const waiting = await addWaitingExport(harness, mo);

    const cancelled = await cancelExport(harness.url, asCookie(mo.cookie), ready.id);
    const deleted = await deleteExport(harness.url, asCookie(mo.cookie), waiting);

    expect(cancelled).toMatchObject({ status: 409, body: { code: 'export_not_live' } });
    expect(deleted).toMatchObject({ status: 409, body: { code: 'export_not_ready' } });
    await cancelExport(harness.url, asCookie(mo.cookie), waiting);
    await deleteExport(harness.url, asCookie(mo.cookie), ready.id);
  });

  it("answers someone else's export as not found, for the Owner and an Admin too, and changes nothing", async () => {
    const ready = await built(asCookie(mo.cookie));
    const waiting = await addWaitingExport(harness, mo);
    await emptyAuditLog(harness.databaseUrl);

    for (const cookie of [harness.cookie, admin]) {
      const cancelled = await cancelExport(harness.url, asCookie(cookie), waiting);
      const deleted = await deleteExport(harness.url, asCookie(cookie), ready.id);

      expect(cancelled).toMatchObject({ status: 404, body: { code: 'export_not_found' } });
      expect(deleted).toMatchObject({ status: 404, body: { code: 'export_not_found' } });
    }
    for (const id of ['nope', '01900000-0000-7000-8000-000000000000']) {
      expect((await cancelExport(harness.url, asCookie(mo.cookie), id)).status).toBe(404);
      expect((await deleteExport(harness.url, asCookie(mo.cookie), id)).status).toBe(404);
    }
    expect(await entries()).toEqual([]);
    expect((await getExport(harness.url, asCookie(mo.cookie), ready.id)).body).toMatchObject({
      state: 'ready',
    });
    await cancelExport(harness.url, asCookie(mo.cookie), waiting);
    await deleteExport(harness.url, asCookie(mo.cookie), ready.id);
  });

  it("lets an access token with documents:read cancel and delete its owner's exports, and refuses a plugin token", async () => {
    const { token } = await addAccessToken(harness.databaseUrl, mo.membershipId, {
      scopes: ['documents:read'],
    });
    const plugin = bearer(await addPluginToken(harness));
    const ready = await built(asCookie(mo.cookie));
    const waiting = await addWaitingExport(harness, mo);

    const refused = [
      await cancelExport(harness.url, plugin, waiting),
      await deleteExport(harness.url, plugin, ready.id),
    ];
    const cancelled = await cancelExport(harness.url, bearer(token), waiting);
    const deleted = await deleteExport(harness.url, bearer(token), ready.id);

    expect(refused.map(({ status, body }) => [status, body.code])).toEqual([
      [403, 'not_for_plugins'],
      [403, 'not_for_plugins'],
    ]);
    expect(cancelled.status).toBe(200);
    expect(deleted.status).toBe(204);
  });

  it('has exactly four export activities, none sending an event', () => {
    const exportActivities = ActivityName.options.filter((activity) =>
      activity.startsWith('export.'),
    );

    expect(exportActivities).toEqual([
      'export.started',
      'export.downloaded',
      'export.cancelled',
      'export.deleted',
    ]);
    expect(exportActivities.map((activity) => eventOfActivity[activity])).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});
