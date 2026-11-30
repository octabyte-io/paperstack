import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, setDeactivated } from '../testing/users.js';

describe('GET /api/v1/documents/{id}', () => {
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

  /** Asks for one document as the signed-in owner (or as `cookie` says). */
  async function view(id: string, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, { headers: { cookie } });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  const notFound = {
    type: 'about:blank',
    title: 'Not Found',
    status: 404,
    detail: 'This document does not exist or you cannot see it.',
    code: 'document_not_found',
  };

  it('answers 200 with the document exactly as its upload (without its duplicates) and the list show it', async () => {
    const upload = await harness.upload([filePart('scan_0042.pdf', realPdf(100))]);
    const { duplicateOf, ...document } = upload.body;
    const listed = await fetch(`${harness.url}/api/v1/documents`, {
      headers: { cookie: harness.cookie },
    });

    const answer = await view(String(upload.body.id));

    expect(duplicateOf).toEqual([]);
    expect(answer).toEqual({ status: 200, body: document });
    expect(answer.body).toMatchObject({ title: 'scan_0042', fileName: 'scan_0042.pdf' });
    expect(await listed.json()).toEqual({ items: [answer.body], nextCursor: null });
  });

  it('says whether the uploader and the last to change it are deactivated, live from their membership', async () => {
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Sara Hill',
    });
    const [id = ''] = await addDocuments(
      harness.databaseUrl,
      { organizationId: harness.owner.organizationId, userId: member.userId },
      1,
    );
    const people = async () => {
      const { body } = await view(id);
      return { createdBy: body.createdBy, updatedBy: body.updatedBy };
    };
    const sara = (deactivated: boolean) => ({ id: member.userId, name: 'Sara Hill', deactivated });

    const before = await people();
    await setDeactivated(harness.url, harness.cookie, member.membershipId, true);
    const deactivated = await people();
    await setDeactivated(harness.url, harness.cookie, member.membershipId, false);
    const reactivated = await people();

    expect([before, deactivated, reactivated]).toEqual([
      { createdBy: sara(false), updatedBy: sara(false) },
      { createdBy: sara(true), updatedBy: sara(true) },
      { createdBy: sara(false), updatedBy: sara(false) },
    ]);
  });

  it('answers an unknown id with 404 document_not_found', async () => {
    expect(await view('019a0000-0000-7000-8000-000000000000')).toEqual({
      status: 404,
      body: notFound,
    });
  });

  it.each(['not-a-uuid', '123', '0'.repeat(32)])(
    'answers the malformed id %j with the same 404',
    async (id) => {
      expect(await view(encodeURIComponent(id))).toEqual({ status: 404, body: notFound });
    },
  );

  it("answers another organization's document with the same 404", async () => {
    const [theirs] = await addDocuments(
      harness.databaseUrl,
      await addOtherOrganization(harness.databaseUrl),
      1,
    );

    expect(await view(String(theirs))).toEqual({ status: 404, body: notFound });
  });

  it('answers a document in the trash with the same 404', async () => {
    const [trashed] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await harness.sql(
      `update documents set deleted_at = now(), deleted_by = created_by where id = '${String(trashed)}'`,
    );

    expect(await view(String(trashed))).toEqual({ status: 404, body: notFound });
  });

  it('answers 401 not_signed_in without a session', async () => {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1);

    expect(await view(String(id), '')).toMatchObject({
      status: 401,
      body: { code: 'not_signed_in' },
    });
  });
});
