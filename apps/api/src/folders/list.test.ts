import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('GET /api/v1/folders', () => {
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

  /** Puts a folder straight into the database and answers its id. */
  async function addFolder(
    name: string,
    parentId: string | null = null,
    organization: { organizationId: string; userId: string } = harness.owner,
  ): Promise<string> {
    const [row] = await harness.sql(
      `insert into folders (organization_id, parent_id, name, created_by, created_at, updated_at)
       values ($1, $2, $3, $4, '2026-03-04T05:06:07Z', '2026-03-05T05:06:07Z') returning id::text`,
      [organization.organizationId, parentId, name, organization.userId],
    );
    return String(row?.id);
  }

  /** Files `count` new documents of the owner straight into `folderId`, and answers their ids. */
  async function addDocumentsIn(folderId: string, count: number): Promise<string[]> {
    const ids = await addDocuments(harness.databaseUrl, harness.owner, count);
    await harness.sql(`update documents set folder_id = $1 where id = any($2::uuid[])`, [
      folderId,
      ids,
    ]);
    return ids;
  }

  async function list(cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/folders`, { headers: { cookie } });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  it('answers an empty list when the organization has no folders', async () => {
    expect(await list()).toEqual({
      status: 200,
      body: { items: [], nextCursor: null, topDocumentCount: 0 },
    });
  });

  it('answers every folder at once, flat, sorted by name ignoring case', async () => {
    const taxes = await addFolder('taxes');
    const clients = await addFolder('Clients');
    const acme = await addFolder('acme', clients);
    const beta = await addFolder('Beta', clients);
    const y2026 = await addFolder('2026', taxes);

    const { status, body } = await list();

    expect(status).toBe(200);
    expect(body.nextCursor).toBeNull();
    expect(body.items).toEqual([
      {
        id: y2026,
        parentId: taxes,
        name: '2026',
        limited: false,
        documentCount: 0,
        createdAt: '2026-03-04T05:06:07.000Z',
        updatedAt: '2026-03-05T05:06:07.000Z',
        level: 'manage',
      },
      expect.objectContaining({ id: acme, parentId: clients, name: 'acme' }),
      expect.objectContaining({ id: beta, parentId: clients, name: 'Beta' }),
      expect.objectContaining({ id: clients, parentId: null, name: 'Clients' }),
      expect.objectContaining({ id: taxes, parentId: null, name: 'taxes' }),
    ]);
  });

  it('counts only the documents directly inside each folder and not in the trash', async () => {
    const clients = await addFolder('Clients');
    const acme = await addFolder('Acme', clients);
    await addDocumentsIn(clients, 2);
    const [trashed = ''] = await addDocumentsIn(acme, 4);
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-10-01T00:00:00Z');
    await addDocuments(harness.databaseUrl, harness.owner, 5);

    const { body } = await list();

    expect(body.items).toEqual([
      expect.objectContaining({ name: 'Acme', documentCount: 3 }),
      expect.objectContaining({ name: 'Clients', documentCount: 2 }),
    ]);
  });

  it('counts the documents at the top, in no folder and not in the trash', async () => {
    const clients = await addFolder('Clients');
    await addDocumentsIn(clients, 2);
    const [trashed = ''] = await addDocuments(harness.databaseUrl, harness.owner, 4);
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-10-01T00:00:00Z');
    await addDocuments(harness.databaseUrl, await addOtherOrganization(harness.databaseUrl), 6);

    const { body } = await list();

    expect(body.topDocumentCount).toBe(3);
  });

  it("leaves out another organization's folders", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await addFolder('Theirs', null, other);
    await addFolder('Ours');

    const { body } = await list();

    expect(body.items).toEqual([expect.objectContaining({ name: 'Ours' })]);
  });

  it('lets a Viewer read the folders', async () => {
    await addFolder('Invoices');
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');

    const { status, body } = await list(await signIn(harness.url, viewer));

    expect(status).toBe(200);
    expect(body.items).toEqual([expect.objectContaining({ name: 'Invoices' })]);
  });
});
