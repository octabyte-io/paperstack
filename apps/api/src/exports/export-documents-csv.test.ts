import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { asCookie, builtZip, startExport } from '../testing/exports.js';
import { valueCalls } from '../testing/fields.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

// `documents.csv` in an export (ADR 0131): one row per document in `files/`, opening in Excel with
// accents right and no formula ever run. Every expected cell is written out here.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Today, as the top folder's name ends. */
const today = () => new Date().toISOString().slice(0, 10);

/** What the document answer says of who uploaded it and when, read after every change. */
interface Viewed {
  fileName: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Clients, as Ann (the Owner) files it: Facture été (3 versions, every field filled in, two tags),
 * `=1+1` (only answered "No" to Paid), and Old ledger in Clients/Read only, where Ali may only view.
 * The fields are made in one order, then Paid is moved to the top.
 */
async function fileClients(harness: Harness, ali: { userId: string }, sara: { userId: string }) {
  const { url, cookie } = harness;
  const call = async (method: string, path: string, body?: object) =>
    JSON.parse((await callApi(url, cookie, method, path, body)).text) as Record<string, unknown>;
  const folder = async (name: string, parentId: string | null) =>
    String((await call('POST', '/api/v1/folders', { name, parentId })).id);
  const upload = async (fileName: string, folderId: string) =>
    String(
      (await harness.upload([filePart(fileName, realPdf(fileName.length))], `?folder=${folderId}`))
        .body.id,
    );
  const clients = await folder('Clients', null);
  const readOnly = await folder('Read only', clients);
  const facture = await upload('Facture été.pdf', clients);
  await harness.addVersion(facture, [filePart('scan 2.pdf', realPdf(4002))]);
  await harness.addVersion(facture, [filePart('scan 3.pdf', realPdf(4003))]);
  const formula = await upload('plain.pdf', clients);
  await call('PATCH', `/api/v1/documents/${formula}`, { title: '=1+1' });
  await upload('Old ledger.pdf', readOnly);
  await limitFolder(url, cookie, readOnly, [ali.userId], 'view');

  const values = valueCalls(harness);
  const notes = await values.addField('Notes', 'text');
  const amount = await values.addField('Amount', 'number');
  const owners = await values.addField('Owners', 'user', { allowMultiple: true });
  const status = await values.addField('Status', 'select');
  const kinds = await values.addField('Kinds', 'multi_select');
  const due = await values.addField('Due', 'date');
  const metAt = await values.addField('Met at', 'date_time');
  const site = await values.addField('Site', 'link');
  const paid = await values.addField('Paid', 'yes_no');
  await call('PATCH', `/api/v1/fields/${paid}`, { before: notes });
  const open = await values.addOption(status, 'Ouvert');
  await values.addOption(status, 'Fermé');
  const bill = await values.addOption(kinds, 'Bill');
  const tax = await values.addOption(kinds, 'Tax');
  await values.set(facture, notes, '=HYPERLINK("http://evil")');
  await values.set(facture, amount, '1234.50');
  await values.set(facture, owners, [sara.userId, ali.userId]);
  await values.set(facture, status, open);
  await values.tick('PUT', facture, kinds, tax);
  await values.tick('PUT', facture, kinds, bill);
  await values.set(facture, due, '2026-03-12');
  await values.set(facture, metAt, '2026-03-12T10:30+01:00');
  await values.set(facture, site, 'https://acme.com/docs');
  await values.set(facture, paid, true);
  await values.set(formula, paid, false);
  for (const name of ['Zürich', 'alpha']) {
    const tag = String((await call('POST', '/api/v1/tags', { name })).id);
    await call('PUT', `/api/v1/documents/${facture}/tags/${tag}`);
  }
  await call('PATCH', `/api/v1/documents/${facture}`, { description: 'Payée en août' });
  const view = async (id: string) => (await values.view(id)).body as unknown as Viewed;
  return { clients, facture: await view(facture), formula: await view(formula) };
}

describe('documents.csv in an export', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let ali: string;
  let world: Awaited<ReturnType<typeof fileClients>>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker(harness);
    const { organizationId } = harness.owner;
    const aliPerson = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Ali Khan',
      email: 'ali@example.com',
    });
    const saraPerson = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Sara Kim',
      email: 'sara@example.com',
    });
    ali = await signIn(harness.url, aliPerson);
    world = await fileClients(harness, aliPerson, saraPerson);
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /** Ali's export of Clients with `versions`, and its `documents.csv` as text. */
  async function documentsCsv(versions: 'all' | 'current') {
    const started = await startExport(harness.url, asCookie(ali), {
      scope: 'folder',
      folderId: world.clients,
      versions,
    });
    const { entries } = await builtZip(harness.url, asCookie(ali), String(started.body.id));
    const csv = entries.find(
      ({ path }) => path === `PaperStack export - Clients - ${today()}/documents.csv`,
    );
    return csv?.bytes ?? Buffer.alloc(0);
  }

  /** The lines `documents.csv` should hold, whichever versions go in. */
  const expectedLines = () => [
    [
      'Path in ZIP',
      'Title',
      'File name',
      'Description',
      'Folder',
      'Tags',
      'Paid',
      'Notes',
      'Amount',
      'Owners',
      'Status',
      'Kinds',
      'Due',
      'Met at',
      'Site',
      'Current version',
      'Number of versions',
      'Uploaded by',
      'Uploaded at',
      'Last changed at',
    ],
    [
      'files/Clients/Facture été.pdf',
      'Facture été',
      world.facture.fileName,
      'Payée en août',
      'Clients',
      'alpha; Zürich',
      'Yes',
      `'=HYPERLINK(""http://evil"")`,
      '1234.50',
      'Sara Kim; Ali Khan',
      'Ouvert',
      'Bill; Tax',
      '2026-03-12',
      '2026-03-12T09:30:00.000Z',
      'https://acme.com/docs',
      '3',
      '3',
      'Ann Lee',
      world.facture.createdAt,
      world.facture.updatedAt,
    ],
    [
      'files/Clients/=1+1.pdf',
      "'=1+1",
      world.formula.fileName,
      '',
      'Clients',
      '',
      'No',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '1',
      '1',
      'Ann Lee',
      world.formula.createdAt,
      world.formula.updatedAt,
    ],
  ];

  /** `lines` as the CSV's text should be, every cell quoted, CRLF ends, BOM first. */
  const asCsv = (lines: string[][]) =>
    `\uFEFF${lines.map((line) => `${line.map((cell) => `"${cell}"`).join(',')}\r\n`).join('')}`;

  it('holds one row per document in files/, every field in its own column in order, with every version counted', async () => {
    const bytes = await documentsCsv('all');

    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString('utf8')).toBe(asCsv(expectedLines()));
  });

  it('counts every version with the current version only, and leaves the View-only document out', async () => {
    const text = (await documentsCsv('current')).toString('utf8');

    expect(text).toBe(asCsv(expectedLines()));
    expect(text).not.toContain('Old ledger');
  });
});
