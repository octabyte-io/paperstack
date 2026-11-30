import { setTimeout as sleep } from 'node:timers/promises';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backupSetup, backupsIn, readBackup } from '../testing/backups.js';
import { runCommand as paperstack } from '../testing/fake-terminal.js';
import { logoClient, logoIdOf, solidPng } from '../testing/logos.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { WatchedStorage } from '../testing/watched-storage.js';

/** How often the api's clean-up tries the files waiting to be deleted, in this test. */
const deletesEveryMs = 200;

describe('paperstack backup while people work', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    harness = await startUploadHarness({ fileDeletesEveryMs: deletesEveryMs });
  });

  afterAll(async () => {
    await harness.stop();
  });

  const call = (method: string, path: string) =>
    fetch(`${harness.url}/api/v1${path}`, { method, headers: { cookie: harness.cookie } });

  async function upload(fileName: string, size: number) {
    const answer = await harness.upload([filePart(fileName, realPdf(size), 'application/pdf')]);
    expect(answer.status).toBe(201);
    return String(answer.body.id);
  }

  const keysOf = async (documentId: string) =>
    (
      await harness.sql(
        'select storage_key from document_versions where document_id = $1 order by version_number',
        [documentId],
      )
    ).map(({ storage_key }) => String(storage_key));

  const logoKeyOf = (logoUrl: unknown) =>
    `${harness.owner.organizationId}/logos/${logoIdOf(logoUrl)}`;

  it('lets uploads, new versions, deleting for good and a logo swap go ahead, and holds exactly the moment of its database copy', async () => {
    const lease = await upload('Lease.pdf', 1000);
    const invoice = await upload('Invoice.pdf', 1100);
    const logos = logoClient(harness);
    const oldLogo = logoKeyOf((await logos.upload(await solidPng(64, 64))).body.logoUrl);
    const [leaseV1 = ''] = await keysOf(lease);
    const [invoiceKey = ''] = await keysOf(invoice);
    const setup = backupSetup(harness.databaseUrl, harness.storageFolder);
    const storage = new WatchedStorage(harness.storageFolder);
    const pause = storage.pauseNextRead();

    const backup = paperstack(['backup', '--json'], setup.env, { storage });
    await pause.reached;
    // People work while the backup is paused right after its database copy: none of it waits.
    const receipt = await upload('Receipt.pdf', 1200);
    const added = await harness.addVersion(lease, [
      filePart('Lease.pdf', realPdf(1300), 'application/pdf'),
    ]);
    expect(added.status).toBe(201);
    expect((await call('DELETE', `/documents/${invoice}`)).status).toBe(204);
    expect((await call('DELETE', `/trash/${invoice}`)).status).toBe(204);
    const newLogo = logoKeyOf((await logos.upload(await solidPng(32, 32))).body.logoUrl);
    // The deleted files wait on the list while the backup runs, through several clean-ups.
    await sleep(deletesEveryMs * 3);
    expect(
      (await harness.sql('select key from files_to_delete order by key')).map(({ key }) =>
        String(key),
      ),
    ).toEqual([invoiceKey, oldLogo].sort());
    expect(await harness.storedKeys()).toEqual(expect.arrayContaining([invoiceKey, oldLogo]));
    pause.resume();
    const ran = await backup;

    expect(ran.code).toBe(0);
    const [file = ''] = backupsIn(setup.backupsFolder);
    const top = file.replace(/\.tar$/, '');
    const files = readBackup(`${setup.backupsFolder}/${file}`)
      .entries.filter((entry) => entry.startsWith(`${top}/files/`))
      .map((entry) => entry.slice(`${top}/files/`.length));
    expect(files).toEqual([leaseV1, invoiceKey, oldLogo].sort());
    const [, leaseV2 = ''] = await keysOf(lease);
    const [receiptKey = ''] = await keysOf(receipt);
    expect(files).not.toContain(leaseV2);
    expect(files).not.toContain(receiptKey);
    expect(files).not.toContain(newLogo);
    expect(JSON.parse(ran.out[0] ?? '')).toMatchObject({
      counts: { documents: 2, versions: 2, logos: 1 },
    });
    // Once the backup has ended, the clean-up deletes what was waiting.
    await expect
      .poll(() => harness.sql('select key from files_to_delete'), { timeout: 10_000 })
      .toEqual([]);
    expect(await harness.storedKeys()).not.toContain(invoiceKey);
    expect(await harness.storedKeys()).not.toContain(oldLogo);
  });
});
