import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('user values on PUT /api/v1/documents/{id}/fields/{fieldId}', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof valueCalls>;
  /** Mo Diaz, a Member of the same organization. */
  let member: { userId: string; cookie: string };
  /** Sara Hill, a Member. */
  let saraId: string;
  /** Vi Park, a Viewer: may be picked, but may not set values. */
  let viewer: { userId: string; cookie: string };

  /** The owner, Mo, Sara and Vi as documents carry them. */
  const ann = () => ({ id: harness.owner.userId, name: 'Ann Lee', deactivated: false });
  const mo = () => ({ id: member.userId, name: 'Mo Diaz', deactivated: false });
  const sara = () => ({ id: saraId, name: 'Sara Hill', deactivated: false });
  const vi = () => ({ id: viewer.userId, name: 'Vi Park', deactivated: false });

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = valueCalls(harness);
    const { organizationId } = harness.owner;
    const mo = await addPerson(harness.databaseUrl, organizationId, 'member');
    member = { userId: mo.userId, cookie: await signIn(harness.url, mo) };
    const sara = await addPerson(harness.databaseUrl, organizationId, 'member', {
      name: 'Sara Hill',
      email: 'sara@example.com',
    });
    saraId = sara.userId;
    const vi = await addPerson(harness.databaseUrl, organizationId, 'viewer', {
      name: 'Vi Park',
      email: 'vi@example.com',
    });
    viewer = { userId: vi.userId, cookie: await signIn(harness.url, vi) };
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** One document added by the owner a while ago, and a user field (many-user unless told). */
  async function documentWithUsers(
    allowMultiple = true,
  ): Promise<{ id: string; reviewers: string }> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return {
      id: String(id),
      reviewers: await calls.addField('Reviewers', 'user', { allowMultiple }),
    };
  }

  /** The `400` that refuses a value, with its one message on `value`. */
  const refused = (message: string) => ({
    status: 400,
    body: expect.objectContaining({
      code: 'validation_failed',
      errors: [{ field: 'value', message }],
    }) as unknown,
  });

  it('stores users in the order sent and reads them back as a list of people', async () => {
    const { id, reviewers } = await documentWithUsers();

    const saved = await calls.set(id, reviewers, [saraId, harness.owner.userId, member.userId]);

    const values = [{ fieldId: reviewers, value: [sara(), ann(), mo()] }];
    expect(saved).toMatchObject({ status: 200, body: { values } });
    expect((await calls.view(id)).body).toMatchObject({ values });
  });

  it('reads a one-user field as a list too, with only id, name and deactivated', async () => {
    const { id, reviewers } = await documentWithUsers(false);

    await calls.set(id, reviewers, [saraId]);

    expect((await calls.view(id)).body.values).toEqual([{ fieldId: reviewers, value: [sara()] }]);
  });

  it('replaces the whole list in one call, new order included', async () => {
    const { id, reviewers } = await documentWithUsers();
    await calls.set(id, reviewers, [saraId, member.userId]);

    const replaced = await calls.set(id, reviewers, [viewer.userId, saraId]);

    expect(replaced.body).toMatchObject({ values: [{ value: [vi(), sara()] }] });
  });

  it('clears the field on an empty list, as DELETE does, and is fine on an empty field', async () => {
    const { id, reviewers } = await documentWithUsers();
    await calls.set(id, reviewers, [saraId]);

    const cleared = await calls.set(id, reviewers, []);
    const again = await calls.set(id, reviewers, []);

    expect(cleared).toMatchObject({ status: 200, body: { values: [] } });
    expect(again).toMatchObject({ status: 200, body: { values: [] } });
    await calls.set(id, reviewers, [saraId]);
    expect(await calls.clear(id, reviewers)).toMatchObject({ status: 200, body: { values: [] } });
  });

  describe('shape', () => {
    it('refuses the same user twice, whatever the case, never dropping the repeat', async () => {
      const { id, reviewers } = await documentWithUsers();
      const twice = 'The same user is in the list twice.';

      expect(await calls.set(id, reviewers, [saraId, saraId])).toMatchObject(refused(twice));
      expect(await calls.set(id, reviewers, [saraId, saraId.toUpperCase()])).toMatchObject(
        refused(twice),
      );
      expect((await calls.view(id)).body).toMatchObject({ values: [] });
    });

    it('refuses two users in a one-user field, and takes one', async () => {
      const { id, reviewers } = await documentWithUsers(false);

      expect(await calls.set(id, reviewers, [saraId, member.userId])).toMatchObject(
        refused('This field takes only one user.'),
      );
      expect((await calls.set(id, reviewers, [member.userId])).body).toMatchObject({
        values: [{ value: [mo()] }],
      });
    });

    it('refuses text on a user field and a list on a text field', async () => {
      const { id, reviewers } = await documentWithUsers();
      const vendor = await calls.addField('Vendor', 'text');

      expect(await calls.set(id, reviewers, saraId)).toMatchObject(
        refused('Must be a list of user ids.'),
      );
      expect(await calls.set(id, vendor, [saraId])).toMatchObject(refused('Must be a string.'));
      expect(await calls.set(id, reviewers, [12])).toMatchObject({ status: 400 });
    });
  });

  describe('updated time', () => {
    /** Puts updated at and by back to the owner a while ago, and answers the document then. */
    async function putBack(id: string) {
      await harness.sql('update documents set updated_at = $2, updated_by = $3 where id = $1', [
        id,
        '2026-01-02T03:04:05Z',
        harness.owner.userId,
      ]);
      return (await calls.view(id)).body;
    }

    it('moves updated at and by on adding, removing, replacing and reordering', async () => {
      const { id, reviewers } = await documentWithUsers();
      await calls.set(id, reviewers, [saraId]);
      const changes = [
        [saraId, member.userId],
        [member.userId, saraId],
        [member.userId],
        [viewer.userId],
      ];

      for (const users of changes) {
        const before = await putBack(id);
        const changed = await calls.set(id, reviewers, users, member.cookie);

        expect(changed.body).toMatchObject({ updatedBy: mo() });
        expect(changed.body.updatedAt).not.toBe(before.updatedAt);
      }
    });

    it('stays put when the same list is sent again', async () => {
      const { id, reviewers } = await documentWithUsers();
      await calls.set(id, reviewers, [saraId, member.userId]);
      const settled = await putBack(id);

      const again = await calls.set(id, reviewers, [saraId, member.userId], member.cookie);

      expect(again).toEqual({ status: 200, body: { ...settled, level: 'delete' } });
    });
  });

  describe('who may and what is found', () => {
    it('refuses a Viewer with 403 not_allowed and lets a Member set users', async () => {
      const { id, reviewers } = await documentWithUsers();

      expect(await calls.set(id, reviewers, [viewer.userId], viewer.cookie)).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
      expect(await calls.set(id, reviewers, [viewer.userId], member.cookie)).toMatchObject({
        status: 200,
        body: { values: [{ value: [vi()] }] },
      });
    });

    it('answers 404 document_not_found for a trashed document', async () => {
      const { id, reviewers } = await documentWithUsers();
      await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-03-01T10:00:00Z');

      expect(await calls.set(id, reviewers, [saraId])).toMatchObject({
        status: 404,
        body: { code: 'document_not_found' },
      });
    });

    it('keeps users in the trash and brings them back on restore', async () => {
      const { id, reviewers } = await documentWithUsers();
      await calls.set(id, reviewers, [saraId, member.userId]);

      await fetch(`${harness.url}/api/v1/documents/${id}`, {
        method: 'DELETE',
        headers: { cookie: harness.cookie },
      });
      await fetch(`${harness.url}/api/v1/trash/${id}/restore`, {
        method: 'POST',
        headers: { cookie: harness.cookie },
      });

      expect((await calls.view(id)).body).toMatchObject({
        values: [{ fieldId: reviewers, value: [sara(), mo()] }],
      });
    });
  });

  /** The value changes the audit log lists, newest first: each one's activity and details. */
  const valueChanges = async () =>
    (await recordedEntries(harness.url, harness.cookie))
      .filter(({ activity }) => activity.startsWith('document.field_'))
      .map(({ activity, details }) => [activity, details]);

  it('records the users by name in their order, before and after', async () => {
    const { id, reviewers } = await documentWithUsers();

    await calls.set(id, reviewers, [member.userId]);
    await calls.set(id, reviewers, [saraId, member.userId]);
    await calls.set(id, reviewers, []);

    expect(await valueChanges()).toEqual([
      [
        'document.field_cleared',
        { field: 'Reviewers', value: { from: ['Sara Hill', 'Mo Diaz'], to: null } },
      ],
      [
        'document.field_set',
        { field: 'Reviewers', value: { from: ['Mo Diaz'], to: ['Sara Hill', 'Mo Diaz'] } },
      ],
      ['document.field_set', { field: 'Reviewers', value: { from: null, to: ['Mo Diaz'] } }],
    ]);
  });
});
