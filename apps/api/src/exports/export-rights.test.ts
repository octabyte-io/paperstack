import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { emptyAuditLog } from '../testing/audit.js';
import {
  addReadyExport,
  addWaitingExport,
  asCookie,
  type Caller,
  downloadExport,
  getExport,
  startExport,
  startFolderExport,
  stopWhileBuilding,
  waitForExport,
} from '../testing/exports.js';
import { callApi } from '../testing/folder-access.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, type Person, setDeactivated, signIn } from '../testing/users.js';
import { WatchedStorage } from '../testing/watched-storage.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

describe('a person who loses their rights loses their exports', () => {
  let harness: Harness;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let folderId: string;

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
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /** A new person of `role` in the owner's organization, signed in. */
  async function person(role: 'admin' | 'member', email: string) {
    const added = await addPerson(harness.databaseUrl, harness.owner.organizationId, role, {
      email,
    });
    return { ...added, cookie: await signIn(harness.url, added) };
  }

  /** Starts an export of `input` as `caller` and waits until it is built. */
  async function built(caller: Caller, input: Record<string, unknown>) {
    const started = await startExport(harness.url, caller, input);
    return waitForExport(harness.url, caller, String(started.body.id));
  }

  /** Whether export `id`'s ZIP is in local storage. */
  const stored = (id: string) =>
    access(join(harness.storageFolder, 'exports', harness.owner.organizationId, id)).then(
      () => true,
      () => false,
    );

  /** The state of each of `starter`'s exports, by id. */
  async function statesOf(starter: Person) {
    const rows = await harness.sql('select id::text, state from exports where membership_id = $1', [
      starter.membershipId,
    ]);
    return Object.fromEntries(rows.map(({ id, state }) => [String(id), String(state)]));
  }

  /** Changes membership `membershipId`'s role through the api, as the Owner. */
  async function changeRole(membershipId: string, role: string) {
    const answer = await callApi(
      harness.url,
      harness.cookie,
      'PATCH',
      `/api/v1/memberships/${membershipId}`,
      { role },
    );
    expect(answer.status, answer.text).toBe(200);
  }

  it('cancels a deactivated person’s running export, deletes their ready one with its file, and lets them download neither', async () => {
    const sara = await person('member', 'sara@example.com');
    const { token } = await addAccessToken(harness.databaseUrl, sara.membershipId, {
      scopes: ['documents:read'],
    });
    const ready = await built(asCookie(sara.cookie), {
      scope: 'folder',
      folderId,
      versions: 'all',
    });
    expect(await stored(ready.id)).toBe(true);

    const { id: running, bytesSent } = await stopWhileBuilding(
      storage,
      async () =>
        String((await startFolderExport(harness.url, asCookie(sara.cookie), folderId)).body.id),
      () => setDeactivated(harness.url, harness.cookie, sara.membershipId, true),
    );

    expect(await statesOf(sara)).toEqual({ [running]: 'cancelled' });
    // It stopped after the first document (2001 bytes), before the second (2002) was written.
    expect(bytesSent).toBeLessThan(2001 + 2002);
    expect(await stored(ready.id)).toBe(false);
    expect(await stored(running)).toBe(false);
    for (const caller of [asCookie(sara.cookie), bearer(token)]) {
      for (const id of [ready.id, running]) {
        expect((await downloadExport(harness.url, caller, id)).status).toBe(401);
      }
    }
  });

  it('takes a demoted Admin’s whole-organization exports and keeps their folder export downloadable', async () => {
    const ada = await person('admin', 'ada@example.com');
    const everything = await built(asCookie(ada.cookie), {
      scope: 'organization',
      versions: 'all',
    });
    const invoices = await built(asCookie(ada.cookie), {
      scope: 'folder',
      folderId,
      versions: 'current',
    });
    const waiting = await addWaitingExport(harness, ada);
    await harness.sql(
      `update exports set scope = 'organization', document_ids = null where id = $1`,
      [waiting],
    );

    await changeRole(ada.membershipId, 'member');

    expect(await statesOf(ada)).toEqual({ [invoices.id]: 'ready', [waiting]: 'cancelled' });
    expect(await stored(everything.id)).toBe(false);
    expect(await stored(invoices.id)).toBe(true);
    expect((await getExport(harness.url, asCookie(ada.cookie), everything.id)).status).toBe(404);
    const download = await downloadExport(harness.url, asCookie(ada.cookie), invoices.id);
    expect(download.status).toBe(200);
    expect(Buffer.from(await download.arrayBuffer()).length).toBe(invoices.sizeBytes);
  });

  it('keeps every export of a Member made Viewer', async () => {
    const mo = await person('member', 'mo@example.com');
    const ready = await addReadyExport(harness, { starter: mo });

    await changeRole(mo.membershipId, 'viewer');

    expect(await statesOf(mo)).toEqual({ [ready]: 'ready' });
    expect(await stored(ready)).toBe(true);
  });

  it('checks at download that the starter is still an active member, even before any clean-up ran', async () => {
    const cal = await person('member', 'cal@example.com');
    const ready = await addReadyExport(harness, { starter: cal });
    // Deactivated straight in the database: nothing cleaned up its export.
    await harness.sql('update memberships set deactivated_at = now() where id = $1', [
      cal.membershipId,
    ]);

    const download = await downloadExport(harness.url, asCookie(cal.cookie), ready);

    expect(download.status).toBe(401);
    expect(await stored(ready)).toBe(true);
  });

  it('checks at download that the starter of a whole-organization export is still Owner or Admin', async () => {
    const ben = await person('admin', 'ben@example.com');
    const ready = await addReadyExport(harness, { starter: ben });
    await harness.sql(
      `update exports set scope = 'organization', document_ids = null where id = $1`,
      [ready],
    );
    await emptyAuditLog(harness.databaseUrl);
    // Demoted straight in the database: nothing cleaned up its export.
    await harness.sql(`update memberships set role = 'member' where id = $1`, [ben.membershipId]);

    const download = await downloadExport(harness.url, asCookie(ben.cookie), ready);

    expect(download.status).toBe(404);
    expect(
      await harness.sql("select 1 from audit_entries where activity = 'export.downloaded'"),
    ).toEqual([]);
  });
});
