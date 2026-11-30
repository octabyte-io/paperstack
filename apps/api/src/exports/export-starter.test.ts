import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import {
  asCookie,
  type Caller,
  downloadExport,
  getExport,
  listExports,
  startFolderExport,
  waitForExport,
} from '../testing/exports.js';
import { callApi } from '../testing/folder-access.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

describe('an export and the person who started it', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let folderId: string;
  let mo: { membershipId: string; cookie: string };
  let admin: string;
  let adminMembershipId: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker(harness);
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
    mo = { membershipId: person.membershipId, cookie: await signIn(harness.url, person) };
    const ada = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'admin', {
      email: 'ada@example.com',
    });
    adminMembershipId = ada.membershipId;
    admin = await signIn(harness.url, ada);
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

  it('lists and reads only your own exports, newest first', async () => {
    const first = await built(asCookie(mo.cookie));
    const second = await built(asCookie(mo.cookie));
    const owners = await built(asCookie(harness.cookie));

    const listed = await listExports(harness.url, asCookie(mo.cookie));
    const ids = (listed.body.items as { id: string }[]).map(({ id }) => id);

    expect(ids.slice(0, 2)).toEqual([second.id, first.id]);
    expect(ids).not.toContain(owners.id);
    expect((await getExport(harness.url, asCookie(mo.cookie), first.id)).status).toBe(200);
  });

  it("answers someone else's export as not found, for the Owner and an Admin too", async () => {
    const mine = await built(asCookie(mo.cookie));

    for (const cookie of [harness.cookie, admin]) {
      const read = await getExport(harness.url, asCookie(cookie), mine.id);
      const download = await downloadExport(harness.url, asCookie(cookie), mine.id);

      expect(read).toMatchObject({ status: 404, body: { code: 'export_not_found' } });
      expect(download.status).toBe(404);
      expect(((await download.json()) as { code: string }).code).toBe('export_not_found');
    }
    expect((await getExport(harness.url, asCookie(mo.cookie), 'nope')).status).toBe(404);
  });

  it('lets an access token with documents:read start, list, read and download its owner’s export', async () => {
    const { token } = await addAccessToken(harness.databaseUrl, mo.membershipId, {
      scopes: ['documents:read'],
    });
    const caller = bearer(token);

    const ready = await built(caller);
    const listed = await listExports(harness.url, caller);
    const download = await downloadExport(harness.url, caller, ready.id);

    expect(ready.state).toBe('ready');
    expect((listed.body.items as { id: string }[])[0]?.id).toBe(ready.id);
    expect((await getExport(harness.url, caller, ready.id)).status).toBe(200);
    expect(download.status).toBe(200);
    expect((await download.arrayBuffer()).byteLength).toBe(ready.sizeBytes);
  });

  it('refuses an access token without documents:read everywhere (insufficient_scope)', async () => {
    const mine = await built(asCookie(admin));
    // Ada, an Admin, may pick team:read; a Member may pick only scopes that give documents:read.
    const { token } = await addAccessToken(harness.databaseUrl, adminMembershipId, {
      scopes: ['team:read'],
    });
    const caller = bearer(token);

    const answers = [
      await startFolderExport(harness.url, caller, folderId),
      await listExports(harness.url, caller),
      await getExport(harness.url, caller, mine.id),
    ];
    const download = await downloadExport(harness.url, caller, mine.id);

    expect(answers.map(({ status, body }) => [status, body.code])).toEqual([
      [403, 'insufficient_scope'],
      [403, 'insufficient_scope'],
      [403, 'insufficient_scope'],
    ]);
    expect(download.status).toBe(403);
    expect(((await download.json()) as { code: string }).code).toBe('insufficient_scope');
  });

  it('refuses a plugin token everywhere (not_for_plugins)', async () => {
    const mine = await built(asCookie(mo.cookie));
    const caller = bearer(await addPluginToken(harness));

    const answers = [
      await startFolderExport(harness.url, caller, folderId),
      await listExports(harness.url, caller),
      await getExport(harness.url, caller, mine.id),
    ];
    const download = await downloadExport(harness.url, caller, mine.id);

    expect(answers.map(({ status, body }) => [status, body.code])).toEqual([
      [403, 'not_for_plugins'],
      [403, 'not_for_plugins'],
      [403, 'not_for_plugins'],
    ]);
    expect(download.status).toBe(403);
  });

  it('builds two exports started together one at a time, in the order they were started', async () => {
    // Mo keeps 5 ready exports by now, so the Admin starts the first.
    const one = await startFolderExport(harness.url, asCookie(admin), folderId);
    const two = await startFolderExport(harness.url, asCookie(harness.cookie), folderId);
    await waitForExport(harness.url, asCookie(admin), String(one.body.id));
    await waitForExport(harness.url, asCookie(harness.cookie), String(two.body.id));

    const [first, second] = await harness.sql(
      'select running_at, ready_at from exports where id = any($1::uuid[]) order by created_at',
      [[one.body.id, two.body.id]],
    );
    expect((first?.ready_at as Date).getTime()).toBeLessThanOrEqual(
      (second?.running_at as Date).getTime(),
    );
  });
});
