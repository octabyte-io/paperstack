import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readEntriesWithEvents } from '../testing/audit.js';
import { callApi } from '../testing/folder-access.js';
import { logoClient, logoIdOf, solidPng } from '../testing/logos.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// Sara (the Owner, Ann Lee here) keeps a script's copy of her organization's settings from events:
// renaming "Acme" to "Acme Ltd", changing the Default level and changing or removing the logo each
// send one organization.updated naming only what changed. A save that changes nothing sends nothing.
describe('organization settings send organization.updated', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.sql(
      `update organizations set name = 'Acme', slug = 'acme', default_level = 'delete', logo_id = null`,
    );
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  async function change(body: Record<string, unknown>): Promise<void> {
    const answer = await callApi(
      harness.url,
      harness.cookie,
      'PATCH',
      '/api/v1/organization',
      body,
    );
    expect(answer.status).toBe(200);
  }

  /** The events every entry written so far sent, newest first. */
  const sentEvents = async () =>
    (await readEntriesWithEvents(harness.url, harness.cookie)).map(({ event }) => event);

  it('renaming "Acme" to "Acme Ltd" sends only changes.name', async () => {
    await change({ name: 'Acme Ltd' });

    expect(await sentEvents()).toEqual([
      expect.objectContaining({
        name: 'organization.updated',
        version: 1,
        organizationId: harness.owner.organizationId,
        doer: { kind: 'person', userId: harness.owner.userId, pluginName: null },
        subject: { kind: 'organization', id: harness.owner.organizationId },
        data: { changes: { name: { from: 'Acme', to: 'Acme Ltd' } } },
      }),
    ]);
  });

  it('changing the slug with the name sends both in one event', async () => {
    await change({ name: 'Acme Ltd', slug: 'acme-ltd' });

    expect(await sentEvents()).toMatchObject([
      {
        name: 'organization.updated',
        data: {
          changes: {
            name: { from: 'Acme', to: 'Acme Ltd' },
            slug: { from: 'acme', to: 'acme-ltd' },
          },
        },
      },
    ]);
  });

  it('changing the Default level sends changes.defaultLevel', async () => {
    await change({ defaultLevel: 'view' });

    expect(await sentEvents()).toMatchObject([
      {
        name: 'organization.updated',
        version: 1,
        data: { changes: { defaultLevel: { from: 'delete', to: 'view' } } },
      },
    ]);
  });

  it('a save that changes nothing sends nothing', async () => {
    await change({ name: 'Acme', slug: 'acme', defaultLevel: 'delete' });

    expect(await harness.sql('select id from events')).toEqual([]);
  });

  it('changing the logo sends changes.logoId, and removing it sends changes.logoId to empty', async () => {
    const logos = logoClient(harness);
    const first = await logos.upload(await solidPng(40, 40));
    const second = await logos.upload(await solidPng(60, 60));
    const firstId = logoIdOf(String(first.body.logoUrl));
    const secondId = logoIdOf(String(second.body.logoUrl));
    expect((await logos.remove()).status).toBe(204);

    expect(await sentEvents()).toMatchObject([
      { name: 'organization.updated', data: { changes: { logoId: { from: secondId, to: null } } } },
      {
        name: 'organization.updated',
        data: { changes: { logoId: { from: firstId, to: secondId } } },
      },
      { name: 'organization.updated', data: { changes: { logoId: { from: null, to: firstId } } } },
    ]);
  });

  it('removing a logo the organization lacks sends nothing', async () => {
    expect((await logoClient(harness).remove()).status).toBe(204);

    expect(await harness.sql('select id from events')).toEqual([]);
  });
});
