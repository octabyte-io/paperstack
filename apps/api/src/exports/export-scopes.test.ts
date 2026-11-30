import { randomUUID } from 'node:crypto';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { emptyAuditLog } from '../testing/audit.js';
import { putInTrash } from '../testing/documents.js';
import { asCookie, builtZip, previewExport, startExport } from '../testing/exports.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Today, as the top folder's name ends. */
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Acme Docs, as Ann (the Owner) files it: Invoice March (3 versions) in Clients; Contract in
 * Clients/Acme beside an empty folder; Old ledger in Read only, where Ali may only view; Salary in
 * HR, limited to Sara; Receipt at the top; an empty Archive at the top; Lease in the trash.
 */
async function fileAcmeDocs(harness: Harness, ali: { userId: string }, sara: { userId: string }) {
  const { url, cookie } = harness;
  const folder = async (name: string, parentId?: string) => {
    const answer = await callApi(url, cookie, 'POST', '/api/v1/folders', {
      name,
      parentId: parentId ?? null,
    });
    return (JSON.parse(answer.text) as { id: string }).id;
  };
  const upload = async (title: string, folderId: string | null, size: number) => {
    const answer = await harness.upload(
      [filePart(`${title}.pdf`, realPdf(size))],
      folderId === null ? '' : `?folder=${folderId}`,
    );
    return String(answer.body.id);
  };
  const clients = await folder('Clients');
  const acme = await folder('Acme', clients);
  await folder('Empty', acme);
  const readOnly = await folder('Read only', clients);
  const hr = await folder('HR');
  await folder('Archive');

  const invoice = await upload('Invoice March', clients, 3001);
  await harness.addVersion(invoice, [filePart('scan0002.pdf', realPdf(3002))]);
  await harness.addVersion(invoice, [filePart('scan0003.pdf', realPdf(3003))]);
  const contract = await upload('Contract', acme, 3004);
  const ledger = await upload('Old ledger', readOnly, 3005);
  const salary = await upload('Salary', hr, 3006);
  const receipt = await upload('Receipt', null, 3007);
  const lease = await upload('Lease', clients, 3008);

  await limitFolder(url, cookie, readOnly, [ali.userId], 'view');
  await limitFolder(url, cookie, hr, [sara.userId]);
  await putInTrash(harness.databaseUrl, [lease], harness.owner, '2026-10-01');
  return { invoice, contract, ledger, salary, receipt, lease };
}

describe('exporting a selection or the whole organization', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let ali: string;
  let ken: string;
  let vic: string;
  let world: Awaited<ReturnType<typeof fileAcmeDocs>>;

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
    ken = await signIn(
      harness.url,
      await addPerson(harness.databaseUrl, organizationId, 'admin', {
        name: 'Ken Ito',
        email: 'ken@example.com',
      }),
    );
    vic = await signIn(
      harness.url,
      await addPerson(harness.databaseUrl, organizationId, 'viewer', {
        name: 'Vic Lund',
        email: 'vic@example.com',
      }),
    );
    world = await fileAcmeDocs(harness, aliPerson, saraPerson);
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  it('keeps each selected document’s folder path, with only the folders it needs, and leaves the trash and the unseen out', async () => {
    const started = await startExport(harness.url, asCookie(ali), {
      scope: 'selection',
      documentIds: [
        world.contract,
        world.receipt,
        world.ledger,
        world.lease,
        world.salary,
        '01900000-0000-7000-8000-000000000000',
        'nope',
      ],
      versions: 'all',
    });
    const { built, entries } = await builtZip(harness.url, asCookie(ali), String(started.body.id));
    const top = `PaperStack export - Selection - ${today()}`;

    expect(started).toMatchObject({
      status: 202,
      body: {
        state: 'waiting',
        scope: 'selection',
        scopeName: 'Selection',
        folderId: null,
        versions: 'all',
        documentCount: 2,
        leftOutCount: 1,
      },
    });
    expect(built).toMatchObject({ state: 'ready', fileName: `${top}.zip` });
    expect(entries.map(({ path }) => path)).toEqual([
      `${top}/`,
      `${top}/files/`,
      `${top}/files/Clients/`,
      `${top}/files/Clients/Acme/`,
      `${top}/text/`,
      `${top}/text/Clients/`,
      `${top}/text/Clients/Acme/`,
      `${top}/files/Clients/Acme/Contract.pdf`,
      `${top}/files/Receipt.pdf`,
      `${top}/documents.csv`,
      `${top}/export.json`,
      `${top}/left out.csv`,
      `${top}/READ ME.txt`,
    ]);
    expect(entries.at(-2)?.bytes.toString('utf8')).toBe(
      '﻿"Title","Folder","Reason"\r\n"Old ledger","Clients/Read only","You may only view it"\r\n',
    );
    // The stored files' own bytes are left out: random PDF bytes can hold "HR" by chance.
    const everything = entries.flatMap(({ path, bytes }) =>
      path.includes('/files/') ? [path] : [path, bytes.toString('utf8')],
    );
    for (const unseen of ['Lease', 'Salary', 'HR']) {
      expect(everything.join('\n')).not.toContain(unseen);
    }
  });

  it('holds every folder of the organization (empty ones too) and the top documents straight in files/', async () => {
    const started = await startExport(harness.url, asCookie(ken), {
      scope: 'organization',
      versions: 'all',
    });
    const { built, entries } = await builtZip(harness.url, asCookie(ken), String(started.body.id));
    const top = `PaperStack export - Acme Docs - ${today()}`;

    expect(started).toMatchObject({
      status: 202,
      body: {
        scope: 'organization',
        scopeName: 'Acme Docs',
        folderId: null,
        versions: 'all',
        documentCount: 5,
        leftOutCount: 0,
      },
    });
    expect(built).toMatchObject({ state: 'ready', fileName: `${top}.zip` });
    expect(entries.map(({ path }) => path)).toEqual([
      `${top}/`,
      `${top}/files/`,
      `${top}/files/Archive/`,
      `${top}/files/Clients/`,
      `${top}/files/Clients/Acme/`,
      `${top}/files/Clients/Acme/Empty/`,
      `${top}/files/Clients/Read only/`,
      `${top}/files/HR/`,
      `${top}/text/`,
      `${top}/text/Archive/`,
      `${top}/text/Clients/`,
      `${top}/text/Clients/Acme/`,
      `${top}/text/Clients/Acme/Empty/`,
      `${top}/text/Clients/Read only/`,
      `${top}/text/HR/`,
      `${top}/files/Clients/Invoice March.pdf`,
      `${top}/files/Clients/Invoice March (version 2).pdf`,
      `${top}/files/Clients/Invoice March (version 1).pdf`,
      `${top}/files/Clients/Acme/Contract.pdf`,
      `${top}/files/Clients/Read only/Old ledger.pdf`,
      `${top}/files/HR/Salary.pdf`,
      `${top}/files/Receipt.pdf`,
      `${top}/documents.csv`,
      `${top}/export.json`,
      `${top}/left out.csv`,
      `${top}/READ ME.txt`,
    ]);
  });

  it('holds no older files with "Current version only"', async () => {
    const started = await startExport(harness.url, asCookie(harness.cookie), {
      scope: 'organization',
      versions: 'current',
    });
    const { entries } = await builtZip(
      harness.url,
      asCookie(harness.cookie),
      String(started.body.id),
    );

    expect(started.body).toMatchObject({ versions: 'current', documentCount: 5 });
    const paths = entries.map(({ path }) => path);
    expect(paths.filter((path) => path.includes('(version'))).toEqual([]);
    expect(paths.filter((path) => path.endsWith('.pdf'))).toHaveLength(5);
    expect(paths).toContain(
      `PaperStack export - Acme Docs - ${today()}/files/Clients/Invoice March.pdf`,
    );
  });

  it('refuses a whole-organization export to a Member or a Viewer, saving nothing', async () => {
    const before = await harness.sql('select count(*)::int as count from exports');
    for (const cookie of [ali, vic]) {
      const refused = await startExport(harness.url, asCookie(cookie), {
        scope: 'organization',
        versions: 'all',
      });

      expect(refused).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    }
    expect(await harness.sql('select count(*)::int as count from exports')).toEqual(before);
  });

  it('refuses a selection naming no document', async () => {
    const refused = await startExport(harness.url, asCookie(ali), {
      scope: 'selection',
      documentIds: [],
      versions: 'all',
    });

    expect(refused.status).toBe(400);
  });

  it('takes a selection of any number of documents, counting only those it can see', async () => {
    const strangers = Array.from({ length: 1500 }, () => randomUUID());
    const preview = await previewExport(harness.url, asCookie(ali), {
      scope: 'selection',
      documentIds: [world.invoice, world.receipt, ...strangers],
    });

    expect(preview).toMatchObject({ status: 200, body: { documentCount: 2, leftOutCount: 0 } });
  });

  it('answers a selection too large to send with a 413 that says to select fewer', async () => {
    const strangers = Array.from({ length: 5000 }, () => randomUUID());
    const refused = await previewExport(harness.url, asCookie(ali), {
      scope: 'selection',
      documentIds: strangers,
    });

    expect(refused).toMatchObject({ status: 413, body: { code: 'request_too_large' } });
  });

  it('records the scope and the version choice in export.started', async () => {
    await emptyAuditLog(harness.databaseUrl);
    const selection = await startExport(harness.url, asCookie(ali), {
      scope: 'selection',
      documentIds: [world.invoice],
      versions: 'current',
    });
    const organization = await startExport(harness.url, asCookie(ken), {
      scope: 'organization',
      versions: 'all',
    });
    await builtZip(harness.url, asCookie(ali), String(selection.body.id));
    await builtZip(harness.url, asCookie(ken), String(organization.body.id));

    expect(
      await harness.sql(
        `select details from audit_entries where activity = 'export.started' order by happened_at`,
      ),
    ).toEqual([
      {
        details: {
          export: selection.body.id,
          scope: 'selection',
          versions: 'current',
          documents: 1,
          leftOut: 0,
        },
      },
      {
        details: {
          export: organization.body.id,
          scope: 'organization',
          versions: 'all',
          documents: 5,
          leftOut: 0,
        },
      },
    ]);
  });
});
