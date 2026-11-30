import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { emptyAuditLog } from '../testing/audit.js';
import { putInTrash } from '../testing/documents.js';
import {
  asCookie,
  downloadExport,
  readZip,
  sha256Of,
  startFolderExport,
  waitForExport,
} from '../testing/exports.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/**
 * Clients, as Ann (the Owner) files it: Invoice March with 3 versions at its top; Acme holding
 * Contract and an empty folder; Read only, where Ali may only view, holding Old ledger; HR,
 * limited to Sara, holding Salary and an empty Payroll; Lease in the trash; Secret plan limited to
 * Sara. Elsewhere, outside Clients, holds Not mine.
 */
async function fileClients(harness: Harness, ali: { userId: string }, sara: { userId: string }) {
  const { url, cookie } = harness;
  const folder = async (name: string, parentId?: string) => {
    const answer = await callApi(url, cookie, 'POST', '/api/v1/folders', {
      name,
      parentId: parentId ?? null,
    });
    return (JSON.parse(answer.text) as { id: string }).id;
  };
  const files: Record<string, Buffer> = {};
  const upload = async (title: string, folderId: string, size: number) => {
    files[title] = realPdf(size);
    const answer = await harness.upload(
      [filePart(`${title}.pdf`, files[title])],
      `?folder=${folderId}`,
    );
    return String(answer.body.id);
  };
  const clients = await folder('Clients');
  const acme = await folder('Acme', clients);
  await folder('Empty', acme);
  const readOnly = await folder('Read only', clients);
  const hr = await folder('HR', clients);
  await folder('Payroll', hr);
  const elsewhere = await folder('Elsewhere');

  const invoice = await upload('Invoice March', clients, 1001);
  files['Invoice March v2'] = realPdf(1002);
  files['Invoice March v3'] = realPdf(1003);
  await harness.addVersion(invoice, [filePart('scan0002.pdf', files['Invoice March v2'])]);
  await harness.addVersion(invoice, [filePart('scan0003.pdf', files['Invoice March v3'])]);
  await upload('Contract', acme, 1004);
  await upload('Old ledger', readOnly, 1005);
  await upload('Salary', hr, 1006);
  const lease = await upload('Lease', clients, 1007);
  const secret = await upload('Secret plan', clients, 1008);
  await upload('Not mine', elsewhere, 1009);

  await limitFolder(url, cookie, readOnly, [ali.userId], 'view');
  await limitFolder(url, cookie, hr, [sara.userId]);
  await limitDocument(url, cookie, secret, [{ userId: sara.userId, level: 'manage' }]);
  await putInTrash(harness.databaseUrl, [lease], harness.owner, '2026-10-01');
  return { clients, hr, files };
}

describe('exporting a folder', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let ali: string;
  let sara: string;
  let world: Awaited<ReturnType<typeof fileClients>>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker(harness);
    const aliPerson = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Ali Khan',
      email: 'ali@example.com',
    });
    const saraPerson = await addPerson(
      harness.databaseUrl,
      harness.owner.organizationId,
      'member',
      {
        name: 'Sara Kim',
        email: 'sara@example.com',
      },
    );
    ali = await signIn(harness.url, aliPerson);
    sara = await signIn(harness.url, saraPerson);
    world = await fileClients(harness, aliPerson, saraPerson);
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /** Ali's export of Clients, built, with its ZIP downloaded. */
  async function exportAsAli() {
    const started = await startFolderExport(harness.url, asCookie(ali), world.clients);
    const id = String(started.body.id);
    const built = await waitForExport(harness.url, asCookie(ali), id);
    const download = await downloadExport(harness.url, asCookie(ali), id);
    const zip = Buffer.from(await download.arrayBuffer());
    return { started, id, built, download, zip };
  }

  it('starts waiting, is built to ready by the worker, and holds the folder as Ali may take it', async () => {
    const { started, built, download, zip } = await exportAsAli();
    const top = `PaperStack export - Clients - ${new Date().toISOString().slice(0, 10)}`;

    expect(started.status).toBe(202);
    expect(started.body).toMatchObject({
      state: 'waiting',
      origin: 'web',
      scope: 'folder',
      scopeName: 'Clients',
      folderId: world.clients,
      versions: 'all',
      documentCount: 2,
      leftOutCount: 1,
    });
    expect(built).toMatchObject({
      state: 'ready',
      documentCount: 2,
      leftOutCount: 1,
      documentsDone: 2,
      fileName: `${top}.zip`,
      sizeBytes: zip.length,
    });
    expect(download.status).toBe(200);
    const entries = await readZip(zip);
    expect(entries.map(({ path }) => path)).toEqual([
      `${top}/`,
      `${top}/files/`,
      `${top}/files/Clients/`,
      `${top}/files/Clients/Acme/`,
      `${top}/files/Clients/Acme/Empty/`,
      `${top}/files/Clients/Read only/`,
      `${top}/text/`,
      `${top}/text/Clients/`,
      `${top}/text/Clients/Acme/`,
      `${top}/text/Clients/Acme/Empty/`,
      `${top}/text/Clients/Read only/`,
      `${top}/files/Clients/Invoice March.pdf`,
      `${top}/files/Clients/Invoice March (version 2).pdf`,
      `${top}/files/Clients/Invoice March (version 1).pdf`,
      `${top}/files/Clients/Acme/Contract.pdf`,
      `${top}/documents.csv`,
      `${top}/export.json`,
      `${top}/left out.csv`,
      `${top}/READ ME.txt`,
    ]);
    const bytes = new Map(entries.map((entry) => [entry.path, entry.bytes]));
    const expected: [string, string][] = [
      ['Invoice March.pdf', 'Invoice March v3'],
      ['Invoice March (version 2).pdf', 'Invoice March v2'],
      ['Invoice March (version 1).pdf', 'Invoice March'],
      ['Acme/Contract.pdf', 'Contract'],
    ];
    const stored = (await harness.sql('select sha256 from document_versions order by sha256')).map(
      ({ sha256 }) => String(sha256),
    );
    for (const [path, file] of expected) {
      const written = bytes.get(`${top}/files/Clients/${path}`) ?? Buffer.alloc(0);
      expect(written.equals(world.files[file] ?? Buffer.alloc(1))).toBe(true);
      expect(stored).toContain(sha256Of(written));
    }
    expect(bytes.get(`${top}/left out.csv`)?.toString('utf8')).toBe(
      '\uFEFF"Title","Folder","Reason"\r\n"Old ledger","Clients/Read only","You may only view it"\r\n',
    );
  });

  it('never names the trash, nor what is hidden from Ali, anywhere in the ZIP', async () => {
    const { zip } = await exportAsAli();

    const everything = (await readZip(zip))
      // The stored files' own bytes are left out: random PDF bytes can hold "HR" by chance.
      .flatMap(({ path, bytes }) =>
        path.includes('/files/') ? [path] : [path, bytes.toString('utf8')],
      )
      .join('\n');
    for (const hidden of ['Lease', 'Secret plan', 'Salary', 'HR', 'Payroll', 'Not mine']) {
      expect(everything).not.toContain(hidden);
    }
  });

  it('gives Sara what she sees: HR and its empty folder, Salary and Secret plan, Old ledger hidden', async () => {
    const started = await startFolderExport(harness.url, asCookie(sara), world.clients);
    const id = String(started.body.id);
    await waitForExport(harness.url, asCookie(sara), id);
    const download = await downloadExport(harness.url, asCookie(sara), id);

    const paths = (await readZip(Buffer.from(await download.arrayBuffer()))).map(
      ({ path }) => path.split('/files/')[1] ?? path.split('/').at(-1),
    );
    expect(paths).toEqual(
      expect.arrayContaining([
        'Clients/HR/',
        'Clients/HR/Payroll/',
        'Clients/HR/Salary.pdf',
        'Clients/Secret plan.pdf',
      ]),
    );
    expect(paths).not.toContain('Clients/Read only/');
    expect(started.body).toMatchObject({ documentCount: 4, leftOutCount: 0 });
  });

  it('downloads with the safety headers, saved under the ZIP name', async () => {
    const { built, download } = await exportAsAli();

    expect(Object.fromEntries(download.headers)).toMatchObject({
      'content-type': 'application/zip',
      'content-length': String(built.sizeBytes),
      'content-disposition': `attachment; filename="${String(built.fileName)}"`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'private, no-store',
    });
  });

  it('records exactly export.started and export.downloaded, about the organization, naming no folder, and sends no event', async () => {
    await emptyAuditLog(harness.databaseUrl);
    const { id } = await exportAsAli();
    await downloadExport(harness.url, asCookie(ali), id);

    expect(
      await harness.sql(
        'select activity, subject_kind, subject_id::text, details from audit_entries order by happened_at, activity desc',
      ),
    ).toEqual([
      {
        activity: 'export.started',
        subject_kind: 'organization',
        subject_id: harness.owner.organizationId,
        details: {
          export: id,
          scope: 'folder',
          versions: 'all',
          documents: 2,
          leftOut: 1,
        },
      },
      ...[1, 2].map(() => ({
        activity: 'export.downloaded',
        subject_kind: 'organization',
        subject_id: harness.owner.organizationId,
        // Never the file name: it names the folder, and organization entries name no folders.
        details: { export: id },
      })),
    ]);
    expect(
      await harness.sql(
        'select id from events where audit_entry_id in (select id from audit_entries)',
      ),
    ).toEqual([]);
  });

  it('cleans and numbers the names in the ZIP, the same names each time', async () => {
    const answer = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Names?',
      parentId: null,
    });
    const folderId = (JSON.parse(answer.text) as { id: string }).id;
    for (const fileName of ['Invoice.pdf', 'invoice.pdf', 'Q3: costs?.pdf', 'CON.pdf']) {
      await harness.upload([filePart(fileName, realPdf(1100))], `?folder=${folderId}`);
    }
    const pathsOfAnExport = async () => {
      const started = await startFolderExport(harness.url, asCookie(harness.cookie), folderId);
      const id = String(started.body.id);
      await waitForExport(harness.url, asCookie(harness.cookie), id);
      const download = await downloadExport(harness.url, asCookie(harness.cookie), id);
      return (await readZip(Buffer.from(await download.arrayBuffer()))).map(({ path }) => path);
    };

    const first = await pathsOfAnExport();
    const top = `PaperStack export - Names- - ${new Date().toISOString().slice(0, 10)}`;
    expect(first).toEqual([
      `${top}/`,
      `${top}/files/`,
      `${top}/files/Names-/`,
      `${top}/text/`,
      `${top}/text/Names-/`,
      `${top}/files/Names-/Invoice.pdf`,
      `${top}/files/Names-/invoice (2).pdf`,
      `${top}/files/Names-/Q3- costs-.pdf`,
      `${top}/files/Names-/_CON.pdf`,
      `${top}/documents.csv`,
      `${top}/export.json`,
      `${top}/left out.csv`,
      `${top}/READ ME.txt`,
    ]);
    expect(await pathsOfAnExport()).toEqual(first);
  });

  it('answers a folder hidden from Ali, or none at all, as not found', async () => {
    for (const folderId of [world.hr, '01900000-0000-7000-8000-000000000000', 'nope']) {
      const refused = await startFolderExport(harness.url, asCookie(ali), folderId);

      expect(refused).toMatchObject({ status: 404, body: { code: 'folder_not_found' } });
    }
  });
});
