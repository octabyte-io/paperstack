import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  deletePlugin,
  postPlugin,
  type PluginStack,
  roomyPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';
import { dataNewerProblem } from './plugin-data-upgrades.js';

// An older folder put back over newer data: the real "Auto-tag by file type" (two plugin
// migrations) keeps a record, then the older Auto-tag (one migration) takes its folder's place.
// Named `newer-tag` here, so its database logins are this file's alone.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 15_000, interval: 50 });

describe('a plugin folder older than its data', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  let kept: Record<string, unknown>[];
  let journal: Record<string, unknown>[];

  beforeAll(async () => {
    await folder.addAutoTag('newer-tag');
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
    await steps.turnOn('newer-tag', ['documents:write', 'tags:write']);
    await steps.upload('kept.txt');
    await waitUntil(async () => {
      expect(await records()).toHaveLength(1);
    });
    kept = await records();
    journal = await journalRows();
    await folder.addOlderAutoTag('newer-tag');
  });

  afterAll(async () => {
    await stack.stop();
  });

  const records = () => stack.sql('select * from plugin_newer_tag.tagged_documents order by id');
  const journalRows = () =>
    stack.sql('select * from plugin_newer_tag.__drizzle_migrations order by id');
  const post = (path: string) => postPlugin(stack.url, stack.cookie, path);

  it('is held off by the journal check of a worker restarted alone, its events dropped', async () => {
    const workerLog = new RecordingLogger();
    stack = await stack.restartWorker({ workerLogger: workerLog });

    const unheard = await steps.upload('unheard.txt');

    await waitUntil(async () => {
      expect(
        await stack.sql(
          `select state from event_done_marks where handler = 'plugin:newer-tag' and subject_id = $1`,
          [unheard],
        ),
      ).toEqual([{ state: 'dropped' }]);
    });
    expect(workerLog.from('Plugins')).toContainEqual({
      level: 'warn',
      message: 'The plugin newer-tag is held off: Its data is newer than this plugin.',
    });
    expect(await records()).toEqual(kept);
  });

  it('shows as “Data is newer than this plugin” after a restart, its data untouched', async () => {
    stack = await stack.restart();

    const response = await fetch(`${stack.url}/api/v1/plugins/newer-tag`, {
      headers: { cookie: stack.cookie },
    });
    expect(await response.json()).toMatchObject({
      displayName: 'Auto-tag by file type',
      version: '1.0.0',
      state: 'data_newer',
      problems: [dataNewerProblem],
      installed: { version: '1.0.0', enabled: true },
    });
    expect(await records()).toEqual(kept);
    expect(await journalRows()).toEqual(journal);
  });

  it('refuses an install from the older folder, the data kept as it was', async () => {
    expect((await post('newer-tag/disable')).status).toBe(200);
    await deletePlugin(stack.url, stack.cookie, 'newer-tag');
    // Installed nowhere now, so only the install itself checks the data.
    stack = await stack.restart();

    const refused = await post('newer-tag/install');

    expect(refused).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_data_newer',
        detail:
          'Auto-tag by file type’s data is newer than this plugin, so it can’t be installed from this folder.',
      },
    });
    expect(await records()).toEqual(kept);
    expect(await journalRows()).toEqual(journal);
  });
});
