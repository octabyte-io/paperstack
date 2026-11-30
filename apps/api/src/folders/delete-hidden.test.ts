import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminsAsMembers } from '../testing/admins-as-members.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const holdsHidden = {
  status: 409,
  code: 'folder_holds_hidden',
  detail: "You can't delete this folder because it holds things you don't have access to.",
};

// Only the Owner and Admins delete folders today, and they see everything, so Ada, an Admin, is
// given a Member's sight here: as someone who may delete a folder without seeing all of it.
// "Contracts" holds "Leases"; Sara is a Member.
describe('deleting a folder that holds something the person can’t see', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let ada: { membershipId: string; cookie: string };
  let sara: { userId: string; membershipId: string };
  let contracts: string;
  let leases: string;

  beforeAll(async () => {
    const sight = { made: undefined as AdminsAsMembers | undefined };
    harness = await startUploadHarness({
      makeSight: (url) => (sight.made = new AdminsAsMembers(url)),
    });
    if (!sight.made) throw new Error('No stand-in sight');
    const { organizationId } = harness.owner;
    const admin = await addPerson(harness.databaseUrl, organizationId, 'admin', {
      name: 'Ada Admin',
      email: 'ada@example.com',
    });
    sight.made.asMembers.add(admin.membershipId);
    ada = { membershipId: admin.membershipId, cookie: await signIn(harness.url, admin) };
    sara = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Sara Khan',
      email: 'sara@example.com',
    });
  });

  beforeEach(async () => {
    await harness.reset();
    contracts = await make('Contracts', null);
    leases = await make('Leases', contracts);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Makes folder `name` in `parentId` as the Owner and answers its id. */
  async function make(name: string, parentId: string | null): Promise<string> {
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId,
    });
    return (JSON.parse(made.text) as { id: string }).id;
  }

  /** Uploads `name` into folder `folderId` as the Owner, limited to Sara, and answers its id. */
  async function limitedUpload(name: string, folderId: string): Promise<string> {
    const answer = await harness.upload(
      [filePart(name, `The text of ${name}`, 'text/plain')],
      `?folder=${folderId}`,
    );
    const id = String(answer.body.id);
    await limitDocument(harness.url, harness.cookie, id, [{ userId: sara.userId, level: 'edit' }]);
    return id;
  }

  /** What a refused delete could have changed: every document and folder, and the audit log. */
  const snapshot = () =>
    harness.sql(
      `select (select json_agg(d order by id) from documents d) as documents,
              (select json_agg(f order by id) from folders f) as folders,
              (select count(*)::int from audit_entries) as entries`,
    );

  /** Deletes Contracts as `cookie` and answers the status with the problem's code and detail. */
  async function deleteContracts(cookie: string) {
    const answer = await callApi(harness.url, cookie, 'DELETE', `/api/v1/folders/${contracts}`);
    if (answer.status === 204) return { status: 204 };
    const { code, detail } = JSON.parse(answer.text) as { code: string; detail: string };
    return { status: answer.status, code, detail };
  }

  it('refuses when a limited document inside, at any depth, doesn’t name the person', async () => {
    await limitedUpload('Signed lease.txt', leases);
    const before = await snapshot();

    expect(await deleteContracts(ada.cookie)).toEqual(holdsHidden);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses for a limited document in the trash too', async () => {
    const id = await limitedUpload('Old lease.txt', contracts);
    await callApi(harness.url, harness.cookie, 'DELETE', `/api/v1/documents/${id}`);

    expect(await deleteContracts(ada.cookie)).toEqual(holdsHidden);
  });

  it('refuses when a folder inside is hidden from the person', async () => {
    await limitFolder(harness.url, harness.cookie, leases, [sara.userId]);

    expect(await deleteContracts(ada.cookie)).toEqual(holdsHidden);
  });

  it('deletes when the person is named on every limited document inside', async () => {
    const id = await limitedUpload('Signed lease.txt', leases);
    await harness.sql(
      `insert into document_people (document_id, membership_id, level) values ($1, $2, 'delete')`,
      [id, ada.membershipId],
    );

    expect(await deleteContracts(ada.cookie)).toEqual({ status: 204 });
  });

  it('lets the Owner, who sees everything, delete it', async () => {
    await limitedUpload('Signed lease.txt', leases);
    await limitFolder(harness.url, harness.cookie, leases, [sara.userId]);

    expect(await deleteContracts(harness.cookie)).toEqual({ status: 204 });
  });
});
