import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { limitDocument, limitFolder } from '../testing/folder-access.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

// What a plugin sees (ADR 0061): every folder and document that isn't limited, with no level
// there but its scopes, and nothing that is limited.
describe('what a plugin token sees and changes', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    memberCookie = await signIn(harness.url, member);
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.sql("update organizations set default_level = 'delete'");
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Adds folder `name` at the top, straight in the database, and answers its id. */
  async function addFolder(name: string): Promise<string> {
    const [folder] = await harness.sql(
      `insert into folders (organization_id, name, created_by) values ($1, $2, $3) returning id::text`,
      [harness.owner.organizationId, name, harness.owner.userId],
    );
    return String(folder?.id);
  }

  /** One document in folder `folderId` (the top when `null`), answering its id. */
  async function addDocumentIn(folderId: string | null): Promise<string> {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await harness.sql('update documents set folder_id = $2 where id = $1', [id, folderId]);
    return id;
  }

  /** Calls `path` with `headers`, sending `body` as JSON: status and body text. */
  async function call(
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<{ status: number; text: string }> {
    const response = await fetch(`${harness.url}${path}`, {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  }

  const titles = async () =>
    (await harness.sql('select title from documents order by title')).map(({ title }) =>
      String(title),
    );

  it("changes a document in an open folder where the organization's people may only view", async () => {
    await harness.sql("update organizations set default_level = 'view'");
    const id = await addDocumentIn(await addFolder('Sales'));
    const token = await addPluginToken(harness, { scopes: ['documents:write'] });

    const asMember = await call(
      'PATCH',
      `/api/v1/documents/${id}`,
      { cookie: memberCookie },
      {
        title: 'By Mo',
      },
    );
    const asPlugin = await call('PATCH', `/api/v1/documents/${id}`, bearer(token), {
      title: 'By the plugin',
    });

    expect(JSON.parse(asMember.text)).toMatchObject({ code: 'level_too_low' });
    expect(asPlugin.status).toBe(200);
    expect(await titles()).toEqual(['By the plugin']);
  });

  it('answers a limited folder, a document in it and a limited document as missing ones', async () => {
    const hr = await addFolder('HR');
    await limitFolder(harness.url, harness.cookie, hr, [member.userId]);
    const inHr = await addDocumentIn(hr);
    const limited = await addDocumentIn(null);
    await limitDocument(harness.url, harness.cookie, limited, [
      { userId: member.userId, level: 'delete' },
    ]);
    const open = await addDocumentIn(null);
    const token = await addPluginToken(harness);

    const missingDocument = await call('GET', `/api/v1/documents/${unknownId}`, bearer(token));
    const missingFolder = await call('GET', `/api/v1/folders/${unknownId}`, bearer(token));
    const list = await call('GET', '/api/v1/documents', bearer(token));

    expect(missingDocument.status).toBe(404);
    for (const id of [inHr, limited]) {
      const hidden = await call('GET', `/api/v1/documents/${id}`, bearer(token));
      expect({ ...hidden, text: hidden.text.replaceAll(id, unknownId) }).toEqual(missingDocument);
    }
    const hiddenFolder = await call('GET', `/api/v1/folders/${hr}`, bearer(token));
    expect({ ...hiddenFolder, text: hiddenFolder.text.replaceAll(hr, unknownId) }).toEqual(
      missingFolder,
    );
    expect(
      (JSON.parse(list.text) as { items: { id: string }[] }).items.map((item) => item.id),
    ).toEqual([open]);
  });

  it('never deletes for good, nor empties from the trash, what it can’t see', async () => {
    const hr = await addFolder('HR');
    await limitFolder(harness.url, harness.cookie, hr, [member.userId]);
    const inHr = await addDocumentIn(hr);
    const open = await addDocumentIn(null);
    await putInTrash(harness.databaseUrl, [inHr, open], harness.owner, '2026-06-01T09:00:00Z');
    await harness.sql("update documents set title = 'Payroll' where id = $1", [inHr]);
    const token = await addPluginToken(harness, { scopes: ['trash:delete'] });

    const one = await call('DELETE', `/api/v1/trash/${inHr}`, bearer(token));
    const emptied = await call('DELETE', '/api/v1/trash', bearer(token));

    expect(JSON.parse(one.text)).toMatchObject({ status: 404, code: 'document_not_found' });
    expect(emptied.status).toBe(204);
    expect(await titles()).toEqual(['Payroll']);
  });
});
