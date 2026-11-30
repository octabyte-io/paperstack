import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, setDeactivated } from '../testing/users.js';

interface TrashPage {
  items: { id: string }[];
  nextCursor: string | null;
}

describe('listing the trash', () => {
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

  /** Lists the trash as the signed-in owner, answering status and body. */
  async function listTrash(query = '') {
    const response = await fetch(`${harness.url}/api/v1/trash${query}`, {
      headers: { cookie: harness.cookie },
    });
    return { status: response.status, body: await response.json() };
  }

  const idsOf = (body: unknown) => (body as TrashPage).items.map((item) => item.id);

  it('shows each trashed document with who moved it there, when, and when it is deleted for good', async () => {
    const [id = ''] = await addDocuments(
      harness.databaseUrl,
      harness.owner,
      1,
      '2026-03-01T10:00:00Z',
    );
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Mo Member',
      email: `member-${id}@example.com`,
    });
    await putInTrash(harness.databaseUrl, [id], member, '2026-03-05T08:30:00.123456Z');

    expect(await listTrash()).toEqual({
      status: 200,
      body: {
        items: [
          {
            id,
            title: 'Document 2026-03-01T10:00:00Z #1',
            fileName: 'Document 2026-03-01T10:00:00Z #1.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 1024,
            deletedAt: '2026-03-05T08:30:00.123Z',
            deletedBy: { id: member.userId, name: 'Mo Member', deactivated: false },
            deletedForGoodAt: '2026-04-04T08:30:00.123Z',
            leftToOwnerAndAdmins: false,
            limited: false,
            peopleWithAccess: null,
          },
        ],
        nextCursor: null,
      },
    });
  });

  it('says whether who moved a document there is deactivated, live from their membership', async () => {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      email: `member-${id}@example.com`,
    });
    await putInTrash(harness.databaseUrl, [id], member, '2026-03-05T08:30:00Z');
    const deletedBy = async () =>
      ((await listTrash()).body as { items: { deletedBy: unknown }[] }).items[0]?.deletedBy;

    await setDeactivated(harness.url, harness.cookie, member.membershipId, true);
    const deactivated = await deletedBy();
    await setDeactivated(harness.url, harness.cookie, member.membershipId, false);
    const reactivated = await deletedBy();

    expect([deactivated, reactivated]).toEqual([
      { id: member.userId, name: 'Mo Diaz', deactivated: true },
      { id: member.userId, name: 'Mo Diaz', deactivated: false },
    ]);
  });

  it("never shows documents in use or another organization's trash", async () => {
    await addDocuments(harness.databaseUrl, harness.owner, 2);
    const other = await addOtherOrganization(harness.databaseUrl);
    const theirs = await addDocuments(harness.databaseUrl, other, 1);
    await putInTrash(harness.databaseUrl, theirs, other, '2026-03-05T08:30:00Z');

    expect(await listTrash()).toEqual({ status: 200, body: { items: [], nextCursor: null } });
  });

  it('lists newest-trashed first, a page at a time, ties in trash time by id', async () => {
    const ids = await addDocuments(harness.databaseUrl, harness.owner, 5, '2026-03-01T10:00:00Z');
    const [first = '', second = '', third = '', fourth = '', fifth = ''] = ids;
    await putInTrash(harness.databaseUrl, [first], harness.owner, '2026-03-02T10:00:00Z');
    await putInTrash(harness.databaseUrl, [second, third], harness.owner, '2026-03-04T10:00:00Z');
    await putInTrash(harness.databaseUrl, [fourth], harness.owner, '2026-03-03T10:00:00Z');
    await putInTrash(harness.databaseUrl, [fifth], harness.owner, '2026-03-05T10:00:00Z');
    const [laterId, earlierId] = [second, third].sort().reverse();

    const pageOne = await listTrash('?limit=2');
    const pageTwo = await listTrash(
      `?limit=2&cursor=${String((pageOne.body as TrashPage).nextCursor)}`,
    );
    const pageThree = await listTrash(
      `?limit=2&cursor=${String((pageTwo.body as TrashPage).nextCursor)}`,
    );

    expect([idsOf(pageOne.body), idsOf(pageTwo.body), idsOf(pageThree.body)]).toEqual([
      [fifth, laterId],
      [earlierId, fourth],
      [first],
    ]);
    expect((pageThree.body as TrashPage).nextCursor).toBeNull();
  });

  it('answers 400 for a cursor the trash list did not give out', async () => {
    const documentsCursor = Buffer.from(
      JSON.stringify({ createdAt: '2026-03-01T10:00:00.000000Z', id: harness.owner.userId }),
    ).toString('base64url');

    const { status, body } = await listTrash(`?cursor=${documentsCursor}`);

    expect({ status, code: (body as { code: string }).code }).toEqual({
      status: 400,
      code: 'validation_failed',
    });
  });
});
