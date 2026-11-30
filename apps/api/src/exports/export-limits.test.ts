import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { putInTrash } from '../testing/documents.js';
import {
  addReadyExport,
  asCookie,
  cancelExport,
  deleteExport,
  previewExport,
  startExport,
} from '../testing/exports.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, type Person, signIn } from '../testing/users.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

const inProgress = {
  status: 409,
  code: 'export_in_progress',
  detail: 'You already have an export being built. Wait for it to finish, or cancel it.',
};
const tooManyReady = {
  status: 409,
  code: 'too_many_ready_exports',
  detail: 'You already keep 5 ready exports. Delete one, or wait for one to expire.',
};
const nothingToExport = {
  status: 409,
  code: 'nothing_to_export',
  detail: 'Nothing to export: you may only view these documents, and export needs Download.',
};

/** A refusal as a preview reports it: the start's code and words, without the status. */
const asReported = ({ code, detail }: { code: string; detail: string }) => ({ code, detail });

/**
 * Acme Docs, as Ann (the Owner) files it: in Clients, Invoice (two versions, 3001 and 3002 bytes),
 * Contract (3003), Memo (3006, limited to Sara) and Lease (3008, in the trash); in Clients/Read
 * only, where Ali may only view, Ledger (3004); in Clients/HR, limited to Sara, Salary (3005); at
 * the top, Receipt (3007).
 */
async function fileAcmeDocs(harness: Harness, ali: Person, sara: Person) {
  const { url, cookie } = harness;
  const folder = async (name: string, parentId: string | null) => {
    const answer = await callApi(url, cookie, 'POST', '/api/v1/folders', { name, parentId });
    return (JSON.parse(answer.text) as { id: string }).id;
  };
  const upload = async (title: string, folderId: string | null, size: number) => {
    const answer = await harness.upload(
      [filePart(`${title}.pdf`, realPdf(size))],
      folderId === null ? '' : `?folder=${folderId}`,
    );
    return String(answer.body.id);
  };
  const clients = await folder('Clients', null);
  const readOnly = await folder('Read only', clients);
  const hr = await folder('HR', clients);
  const invoice = await upload('Invoice', clients, 3001);
  await harness.addVersion(invoice, [filePart('Invoice.pdf', realPdf(3002))]);
  const contract = await upload('Contract', clients, 3003);
  const ledger = await upload('Ledger', readOnly, 3004);
  const salary = await upload('Salary', hr, 3005);
  const memo = await upload('Memo', clients, 3006);
  await upload('Receipt', null, 3007);
  const lease = await upload('Lease', clients, 3008);
  await limitFolder(url, cookie, readOnly, [ali.userId], 'view');
  await limitFolder(url, cookie, hr, [sara.userId]);
  await limitDocument(url, cookie, memo, [{ userId: sara.userId, level: 'delete' }]);
  await putInTrash(harness.databaseUrl, [lease], harness.owner, '2026-10-01');
  return { clients, hr, invoice, contract, ledger, salary, memo, lease };
}

// No worker runs here: a started export stays waiting.
describe('what an export would hold, and the limits on starting one', () => {
  let harness: Harness;
  let ali: Person & { cookie: string };
  let ken: Person & { cookie: string };
  let mo: string;
  let world: Awaited<ReturnType<typeof fileAcmeDocs>>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const { organizationId } = harness.owner;
    const person = async (role: 'member' | 'admin', name: string, email: string) => {
      const added = await addPerson(harness.databaseUrl, organizationId, role, { name, email });
      return { ...added, cookie: await signIn(harness.url, added) };
    };
    ali = await person('member', 'Ali Khan', 'ali@example.com');
    const sara = await person('member', 'Sara Kim', 'sara@example.com');
    ken = await person('admin', 'Ken Ito', 'ken@example.com');
    mo = (await person('member', 'Mo Diaz', 'mo@example.com')).cookie;
    world = await fileAcmeDocs(harness, ali, sara);
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('counts what goes in and what is left out of a folder, with both rough sizes, never counting what is hidden', async () => {
    const asAli = await previewExport(harness.url, asCookie(ali.cookie), {
      scope: 'folder',
      folderId: world.clients,
    });
    const asAnn = await previewExport(harness.url, asCookie(harness.cookie), {
      scope: 'folder',
      folderId: world.clients,
    });

    // Ali: Invoice and Contract go in, Ledger is left out; Memo, Salary and Lease are not counted.
    expect(asAli).toEqual({
      status: 200,
      body: {
        documentCount: 2,
        leftOutCount: 1,
        roughSizeBytes: { all: 3001 + 3002 + 3003, current: 3002 + 3003 },
        refusal: null,
        emailsWhenDone: false,
      },
    });
    expect(asAnn.body).toMatchObject({
      documentCount: 5,
      leftOutCount: 0,
      roughSizeBytes: {
        all: 3001 + 3002 + 3003 + 3004 + 3005 + 3006,
        current: 3002 + 3003 + 3004 + 3005 + 3006,
      },
    });
  });

  it('counts a selection and the whole organization', async () => {
    const selection = await previewExport(harness.url, asCookie(ali.cookie), {
      scope: 'selection',
      documentIds: [world.contract, world.ledger, world.salary, world.memo, world.lease, 'nope'],
    });
    const organization = await previewExport(harness.url, asCookie(ken.cookie), {
      scope: 'organization',
    });

    expect(selection.body).toEqual({
      documentCount: 1,
      leftOutCount: 1,
      roughSizeBytes: { all: 3003, current: 3003 },
      refusal: null,
      emailsWhenDone: false,
    });
    expect(organization.body).toEqual({
      documentCount: 6,
      leftOutCount: 0,
      roughSizeBytes: {
        all: 3001 + 3002 + 3003 + 3004 + 3005 + 3006 + 3007,
        current: 3002 + 3003 + 3004 + 3005 + 3006 + 3007,
      },
      refusal: null,
      emailsWhenDone: false,
    });
  });

  it('refuses a preview of the whole organization to a Member, and of a hidden folder as missing', async () => {
    const organization = await previewExport(harness.url, asCookie(ali.cookie), {
      scope: 'organization',
    });
    const hidden = await previewExport(harness.url, asCookie(ali.cookie), {
      scope: 'folder',
      folderId: world.hr,
    });

    expect(organization).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    expect(hidden).toMatchObject({ status: 404, body: { code: 'folder_not_found' } });
  });

  it('refuses to start when every document is View-only, and the preview says so', async () => {
    const onlyViewed = { scope: 'selection', documentIds: [world.ledger, world.memo] };

    const preview = await previewExport(harness.url, asCookie(ali.cookie), onlyViewed);
    const started = await startExport(harness.url, asCookie(ali.cookie), {
      ...onlyViewed,
      versions: 'all',
    });

    expect(preview.body).toMatchObject({
      documentCount: 0,
      leftOutCount: 1,
      refusal: asReported(nothingToExport),
    });
    expect(started).toMatchObject({ status: 409, body: nothingToExport });
    expect(
      await harness.sql('select id from exports where membership_id = $1', [ali.membershipId]),
    ).toEqual([]);
  });

  it('refuses a second start while one is waiting, until it is cancelled', async () => {
    const folder = { scope: 'folder', folderId: world.clients };
    const first = await startExport(harness.url, asCookie(ali.cookie), {
      ...folder,
      versions: 'all',
    });

    const preview = await previewExport(harness.url, asCookie(ali.cookie), folder);
    const second = await startExport(harness.url, asCookie(ali.cookie), {
      ...folder,
      versions: 'current',
    });
    const others = await startExport(harness.url, asCookie(mo), { ...folder, versions: 'all' });
    await cancelExport(harness.url, asCookie(ali.cookie), String(first.body.id));
    const third = await startExport(harness.url, asCookie(ali.cookie), {
      ...folder,
      versions: 'all',
    });

    expect(first.status).toBe(202);
    expect(preview.body).toMatchObject({ documentCount: 2, refusal: asReported(inProgress) });
    expect(second).toMatchObject({ status: 409, body: inProgress });
    expect(others.status).toBe(202);
    expect(third.status).toBe(202);
    await cancelExport(harness.url, asCookie(ali.cookie), String(third.body.id));
    await cancelExport(harness.url, asCookie(mo), String(others.body.id));
  });

  it('refuses a start while 5 ready exports are kept, until one is deleted', async () => {
    const ready: string[] = [];
    for (let made = 0; made < 5; made++)
      ready.push(await addReadyExport(harness, { starter: ken }));
    const everything = { scope: 'organization', versions: 'all' };

    const preview = await previewExport(harness.url, asCookie(ken.cookie), {
      scope: 'organization',
    });
    const refused = await startExport(harness.url, asCookie(ken.cookie), everything);
    await deleteExport(harness.url, asCookie(ken.cookie), String(ready[0]));
    const started = await startExport(harness.url, asCookie(ken.cookie), everything);

    expect(preview.body).toMatchObject({ refusal: asReported(tooManyReady) });
    expect(refused).toMatchObject({ status: 409, body: tooManyReady });
    expect(started.status).toBe(202);
  });

  it('never saves two exports of one person started at the same moment', async () => {
    const folder = { scope: 'folder', folderId: world.clients, versions: 'all' };

    const racing = await Promise.all(
      Array.from({ length: 5 }, () => startExport(harness.url, asCookie(mo), folder)),
    );

    expect(racing.map(({ status }) => status).sort()).toEqual([202, 409, 409, 409, 409]);
  });

  // Last: it restarts the api with email set up.
  it('says an email will follow only once email is set up on the server', async () => {
    const folder = { scope: 'folder', folderId: world.clients };
    const { url } = await harness.restartApi({
      SMTP_HOST: 'smtp.example.com',
      SMTP_FROM_ADDRESS: 'docs@example.com',
      PUBLIC_URL: 'https://docs.example.com',
    });

    const preview = await previewExport(url, asCookie(ali.cookie), folder);

    expect(preview).toMatchObject({ status: 200, body: { emailsWhenDone: true } });
  });
});
