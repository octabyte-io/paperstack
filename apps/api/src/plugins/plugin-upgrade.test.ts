import { olderAutoTagVersion } from '@paperstack/config/older-plugin';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, roomyPluginTimings, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

// Upgrading "Auto-tag by file type": the older Auto-tag (the built one before its newest plugin
// migration, which adds the version number of the file tagged) is installed and keeps a record,
// then PaperStack restarts with the real folder in its place.
// Named `upgraded-tag` here, so its database logins are this file's alone.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 15_000, interval: 50 });

describe('upgrading a plugin’s data at api start', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await folder.addOlderAutoTag('upgraded-tag');
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
    await steps.turnOn('upgraded-tag', ['documents:write', 'tags:write']);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const journal = () =>
    stack.sql(
      'select hash, created_at::text from plugin_upgraded_tag.__drizzle_migrations order by id',
    );
  const records = () =>
    stack.sql('select document_id::text, tag_name from plugin_upgraded_tag.tagged_documents');
  const columns = () =>
    stack.sql(
      `select column_name from information_schema.columns
       where table_schema = 'plugin_upgraded_tag' and table_name = 'tagged_documents'
       order by ordinal_position`,
    );
  const autoTag = async () =>
    (await (
      await fetch(`${stack.url}/api/v1/plugins/upgraded-tag`, { headers: { cookie: stack.cookie } })
    ).json()) as { version: string; state: string; installed: { version: string } | null };

  it('runs the new migration once as the api starts with the newer folder, keeping the older records', async () => {
    const older = await steps.upload('before.txt');
    await waitUntil(async () => {
      expect(await records()).toEqual([{ document_id: older, tag_name: 'Text' }]);
    });
    expect(await journal()).toHaveLength(1);
    expect((await autoTag()).installed?.version).toBe(olderAutoTagVersion);
    expect((await columns()).map(({ column_name }) => column_name)).not.toContain('version_number');

    await folder.addAutoTag('upgraded-tag');
    stack = await stack.restart();

    expect(await journal()).toHaveLength(2);
    expect(await autoTag()).toMatchObject({
      version: '1.0.0',
      state: 'enabled',
      installed: { version: '1.0.0' },
    });
    expect(
      await stack.sql('select tag_name, version_number from plugin_upgraded_tag.tagged_documents'),
    ).toEqual([{ tag_name: 'Text', version_number: null }]);

    const newer = await steps.upload('after.txt');
    await waitUntil(async () => {
      expect(
        await stack.sql(
          'select version_number from plugin_upgraded_tag.tagged_documents where document_id = $1',
          [newer],
        ),
      ).toEqual([{ version_number: 1 }]);
    });
  });

  it('runs nothing at a later start, the journal staying as it was', async () => {
    const before = await journal();

    stack = await stack.restart();

    expect(await journal()).toEqual(before);
    expect((await autoTag()).state).toBe('enabled');
  });
});
