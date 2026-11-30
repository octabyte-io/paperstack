import { realPdf } from '@paperstack/config/test-files';
import contentDisposition from 'content-disposition';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('PATCH /api/v1/documents/{id}', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** Mo Diaz, a Member of the same organization. */
  let member: { userId: string; cookie: string };

  beforeAll(async () => {
    harness = await startUploadHarness();
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    member = { userId: person.userId, cookie: await signIn(harness.url, person) };
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Sends an edit as the signed-in owner (or as `cookie` says). */
  async function edit(id: string, body: unknown, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Reads one document as the signed-in owner. */
  async function view(id: string) {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      headers: { cookie: harness.cookie },
    });
    return (await response.json()) as Record<string, unknown>;
  }

  /** One document added by the owner a while ago, so a real edit visibly moves its updated time. */
  async function addOne(): Promise<string> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return String(id);
  }

  it('saves a new title and answers the updated document', async () => {
    const id = await addOne();

    const answer = await edit(id, { title: 'March electricity bill' });

    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ id, title: 'March electricity bill' });
  });

  it('saves title, file name and description together and keeps them', async () => {
    const id = await addOne();

    const answer = await edit(id, {
      title: 'Lease',
      fileName: 'lease-2026.pdf',
      description: 'Signed copy.\nSecond page has the deposit.',
    });

    expect(answer).toMatchObject({
      status: 200,
      body: {
        title: 'Lease',
        fileName: 'lease-2026.pdf',
        description: 'Signed copy.\nSecond page has the deposit.',
      },
    });
    expect(await view(id)).toEqual(answer.body);
  });

  it('changes only the fields sent', async () => {
    const id = await addOne();
    const before = await view(id);

    const answer = await edit(id, { description: 'Paid.' });

    expect(answer.body).toMatchObject({
      title: before.title,
      fileName: before.fileName,
      description: 'Paid.',
    });
  });

  it('keeps a description with line breaks, blank lines and indents exactly as sent', async () => {
    const id = await addOne();
    const description = 'Signed copy.\r\n\n  - deposit on page 2\n  - keys returned \n';

    await edit(id, { description });

    expect(await view(id)).toMatchObject({ description });
  });

  it('clears the description when sent empty', async () => {
    const id = await addOne();
    await edit(id, { description: 'Old note' });

    expect((await edit(id, { description: '' })).body).toMatchObject({ description: '' });
    expect(await view(id)).toMatchObject({ description: '' });
  });

  it('trims the title and file name, and NFC-normalizes the file name', async () => {
    const id = await addOne();

    const answer = await edit(id, { title: '  Café menu  ', fileName: ' Cafe\u0301 menu.pdf ' });

    expect(answer.body).toMatchObject({ title: 'Café menu', fileName: 'Caf\u00e9 menu.pdf' });
  });

  it('lets the extension change and never changes the MIME type', async () => {
    const id = await addOne();

    const answer = await edit(id, { fileName: 'notes.txt' });

    expect(answer.body).toMatchObject({ fileName: 'notes.txt', mimeType: 'application/pdf' });
  });

  it('keeps titles up to 255 characters, counting each emoji as one', async () => {
    const id = await addOne();

    const answer = await edit(id, { title: '📄'.repeat(255) });

    expect(answer).toMatchObject({ status: 200, body: { title: '📄'.repeat(255) } });
  });

  it.each([
    [{ title: '' }, 'title', "Title can't be empty."],
    [{ title: '   ' }, 'title', "Title can't be empty."],
    [{ title: 'a'.repeat(256) }, 'title', 'Must be at most 255 characters.'],
    [{ title: 'Two\nlines' }, 'title', 'Must be one line of text.'],
    [{ title: 7 }, 'title', 'Must be a string.'],
    [{ fileName: '' }, 'fileName', "File name can't be empty."],
    [{ fileName: '  ' }, 'fileName', "File name can't be empty."],
    [{ fileName: `${'a'.repeat(252)}.pdf` }, 'fileName', 'Must be at most 255 characters.'],
    [{ fileName: 'a/b.pdf' }, 'fileName', "Can't contain /, \\ or control characters."],
    [{ fileName: 'a\\b.pdf' }, 'fileName', "Can't contain /, \\ or control characters."],
    [{ fileName: 'a\u0007b.pdf' }, 'fileName', "Can't contain /, \\ or control characters."],
    [{ description: 'a'.repeat(2001) }, 'description', 'Must be at most 2000 characters.'],
    [{ name: 'Lease.pdf' }, 'name', 'Unknown field.'],
  ])('refuses %j with 400 validation_failed naming %s', async (body, field, message) => {
    const id = await addOne();
    const before = await view(id);

    const answer = await edit(id, body);

    expect(answer).toEqual({
      status: 400,
      body: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'One field needs fixing.',
        code: 'validation_failed',
        errors: [{ field, message }],
      },
    });
    expect(await view(id)).toEqual(before);
  });

  it('changes nothing for an empty body and answers the document as it is', async () => {
    const id = await addOne();
    const before = await view(id);

    expect(await edit(id, {})).toEqual({ status: 200, body: before });
  });

  it('moves updated at and by on a real change only', async () => {
    const id = await addOne();
    const before = await view(id);

    const changed = await edit(id, { title: 'Insurance' }, member.cookie);
    const unchanged = await edit(id, { title: 'Insurance', description: '' });

    expect(changed.body).toMatchObject({ updatedBy: { id: member.userId, name: 'Mo Diaz' } });
    expect(changed.body.updatedAt).not.toBe(before.updatedAt);
    expect(changed.body.createdAt).toBe(before.createdAt);
    expect(unchanged.body).toEqual({ ...changed.body, level: 'manage' });
  });

  it('never moves the document in the list', async () => {
    const older = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-01T00:00:00Z');
    const newer = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-02-01T00:00:00Z');

    await edit(String(older[0]), { title: 'Edited last' });
    const list = await fetch(`${harness.url}/api/v1/documents`, {
      headers: { cookie: harness.cookie },
    });

    const { items } = (await list.json()) as { items: { id: string }[] };
    expect(items.map((item) => item.id)).toEqual([...newer, ...older]);
  });

  const notFound = {
    type: 'about:blank',
    title: 'Not Found',
    status: 404,
    detail: 'This document does not exist or you cannot see it.',
    code: 'document_not_found',
  };

  it.each(['019a0000-0000-7000-8000-000000000000', 'not-a-uuid', '0'.repeat(32)])(
    'answers the unknown or malformed id %j with 404 document_not_found',
    async (id) => {
      expect(await edit(encodeURIComponent(id), { title: 'X' })).toEqual({
        status: 404,
        body: notFound,
      });
    },
  );

  it("answers another organization's document with the same 404 and leaves it alone", async () => {
    const [theirs] = await addDocuments(
      harness.databaseUrl,
      await addOtherOrganization(harness.databaseUrl),
      1,
    );

    expect(await edit(String(theirs), { title: 'Mine now' })).toEqual({
      status: 404,
      body: notFound,
    });
    expect(await harness.sql('select title from documents where id = $1', [theirs])).not.toEqual([
      { title: 'Mine now' },
    ]);
  });

  it('answers a document in the trash with the same 404 and leaves it alone', async () => {
    const id = await addOne();
    await harness.sql(
      'update documents set deleted_at = now(), deleted_by = created_by where id = $1',
      [id],
    );

    expect(await edit(id, { title: 'Back from the dead' })).toEqual({
      status: 404,
      body: notFound,
    });
    expect(await harness.sql('select title from documents where id = $1', [id])).not.toEqual([
      { title: 'Back from the dead' },
    ]);
  });

  it('downloads under the new file name after a rename', async () => {
    const upload = await harness.upload([filePart('scan_0042.pdf', realPdf(100))]);
    const id = String(upload.body.id);

    await edit(id, { fileName: 'Electricity March.pdf' });
    const response = await fetch(`${harness.url}/api/v1/documents/${id}/download`, {
      headers: { cookie: harness.cookie },
    });

    expect(response.status).toBe(200);
    expect(
      contentDisposition.parse(response.headers.get('content-disposition') ?? '').parameters,
    ).toMatchObject({ filename: 'Electricity March.pdf' });
  });

  it('keeps both changes when two people edit different fields', async () => {
    const id = await addOne();

    await edit(id, { title: 'Owner title' });
    await edit(id, { description: 'Member note' }, member.cookie);

    expect(await view(id)).toMatchObject({ title: 'Owner title', description: 'Member note' });
  });

  it('lets the later save win when two people edit the same field, with no 409', async () => {
    const id = await addOne();

    const first = await edit(id, { title: 'Owner title' });
    const later = await edit(id, { title: 'Member title' }, member.cookie);

    expect([first.status, later.status]).toEqual([200, 200]);
    expect(await view(id)).toMatchObject({ title: 'Member title' });
  });

  it('records the title and file name before and after, and only that the description changed', async () => {
    const id = await addOne();
    const title = 'Document 2026-01-02T03:04:05Z #1';

    await edit(id, { title: 'Invoice March', fileName: `${title}.pdf` });
    await edit(id, { title: 'Invoice April', fileName: 'april.pdf', description: 'Paid.' });

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      {
        activity: 'document.edited',
        subject: { kind: 'document', id, name: 'Invoice April' },
        details: {
          title: { from: 'Invoice March', to: 'Invoice April' },
          fileName: { from: `${title}.pdf`, to: 'april.pdf' },
          description: 'changed',
        },
      },
      {
        activity: 'document.edited',
        subject: { kind: 'document', id, name: 'Invoice March' },
        details: { title: { from: title, to: 'Invoice March' } },
      },
    ]);
  });

  it('records nothing for an empty save or one that sends the values already there', async () => {
    const id = await addOne();

    await edit(id, {});
    await edit(id, { title: 'Document 2026-01-02T03:04:05Z #1', description: '' });

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([]);
  });

  it('records nothing for a refused edit', async () => {
    const id = await addOne();

    const answer = await edit(id, {
      title: 'Invoice',
      folderId: '01900000-0000-7000-8000-000000000000',
    });

    expect(answer.status).toBe(404);
    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([]);
  });

  it('records nothing for opening a document', async () => {
    const id = await addOne();

    await view(id);

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([]);
  });
});
