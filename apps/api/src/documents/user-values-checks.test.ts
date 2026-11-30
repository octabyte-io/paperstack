import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, setDeactivated } from '../testing/users.js';

describe('which users a user value takes', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof valueCalls>;
  /** Sara Hill, a Member, deactivated by some tests. */
  let sara: { userId: string; membershipId: string };
  /** Mo Diaz, a Member. */
  let moId: string;

  const saraAs = (deactivated: boolean) => ({ id: sara.userId, name: 'Sara Hill', deactivated });
  const mo = () => ({ id: moId, name: 'Mo Diaz', deactivated: false });

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = valueCalls(harness);
    const { organizationId } = harness.owner;
    moId = (await addPerson(harness.databaseUrl, organizationId, 'member')).userId;
    sara = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Sara Hill',
      email: 'sara@example.com',
    });
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.sql('update memberships set deactivated_at = null where id = $1', [
      sara.membershipId,
    ]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** One document and a many-user user field named Reviewers. */
  async function documentWithUsers(): Promise<{ id: string; reviewers: string }> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    return {
      id: String(id),
      reviewers: await calls.addField('Reviewers', 'user', { allowMultiple: true }),
    };
  }

  const deactivate = (deactivated: boolean) =>
    setDeactivated(harness.url, harness.cookie, sara.membershipId, deactivated);

  const saraDeactivated = () => ({
    status: 409,
    body: expect.objectContaining({
      code: 'user_deactivated',
      detail: "Sara Hill is deactivated and can't be picked.",
      user: saraAs(true),
    }) as unknown,
  });

  it("answers 404 user_not_found for a malformed, unknown, another organization's or only invited id", async () => {
    const { id, reviewers } = await documentWithUsers();
    const other = await addOtherOrganization(harness.databaseUrl);
    const theirs = await addPerson(harness.databaseUrl, other.organizationId, 'member', {
      name: 'Bo Chen',
      email: 'bo@example.com',
    });
    // Ivy Ng is a user with a pending invite to this organization, and no membership in it.
    const [invited] = await harness.sql(
      `with ivy as (insert into users (name, email) values ('Ivy Ng', 'ivy@example.com') returning id),
            invite as (insert into invites (organization_id, email, role, invited_by, link_hash,
                                            link_made_by, sent_at, expires_at)
                       values ($1, 'ivy@example.com', 'member', $2, md5('x'), $2, now(),
                               now() + interval '7 days'))
       select id::text from ivy`,
      [harness.owner.organizationId, harness.owner.userId],
    );
    await calls.set(id, reviewers, [moId]);

    for (const userId of ['not-an-id', crypto.randomUUID(), theirs.userId, String(invited?.id)]) {
      expect(await calls.set(id, reviewers, [moId, userId])).toMatchObject({
        status: 404,
        body: { code: 'user_not_found' },
      });
    }
    expect((await calls.view(id)).body).toMatchObject({ values: [{ value: [mo()] }] });
  });

  it('answers 409 user_deactivated naming a deactivated user newly added', async () => {
    const { id, reviewers } = await documentWithUsers();
    await deactivate(true);

    expect(await calls.set(id, reviewers, [moId, sara.userId])).toMatchObject(saraDeactivated());
    expect((await calls.view(id)).body).toMatchObject({ values: [] });
  });

  it('keeps saving a field that holds a deactivated user, who once removed is not taken back', async () => {
    const { id, reviewers } = await documentWithUsers();
    await calls.set(id, reviewers, [sara.userId]);
    await deactivate(true);

    const added = await calls.set(id, reviewers, [sara.userId, moId]);
    const reordered = await calls.set(id, reviewers, [moId, sara.userId]);
    const removed = await calls.set(id, reviewers, [moId]);
    const back = await calls.set(id, reviewers, [moId, sara.userId]);

    expect(added.body).toMatchObject({ values: [{ value: [saraAs(true), mo()] }] });
    expect(reordered.body).toMatchObject({ values: [{ value: [mo(), saraAs(true)] }] });
    expect(removed.body).toMatchObject({ values: [{ value: [mo()] }] });
    expect(back).toMatchObject(saraDeactivated());
  });

  it('keeps a value of only a deactivated user, and only flips deactivated on reactivating', async () => {
    const { id, reviewers } = await documentWithUsers();
    await calls.set(id, reviewers, [sara.userId]);

    await deactivate(true);
    const deactivated = (await calls.view(id)).body;
    await deactivate(false);
    const reactivated = (await calls.view(id)).body;

    expect(deactivated.values).toEqual([{ fieldId: reviewers, value: [saraAs(true)] }]);
    expect(reactivated.values).toEqual([{ fieldId: reviewers, value: [saraAs(false)] }]);
    expect(reactivated.updatedAt).toBe(deactivated.updatedAt);
  });
});
