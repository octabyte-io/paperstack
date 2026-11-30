import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addListener, heardBy } from '../testing/listening-plugins.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { callPlugin, type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addSettingsCheck, reportsOf, saveSettings } from '../testing/settings-check-plugin.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

// The "Needs settings" hold seen from outside: the real api and worker, and a listening plugin
// whose required secret stops opening while it is on.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

/**
 * Spoils plugin `name`'s stored API key (a byte of its tag), so the secrets key no longer opens it
 * and the plugin is held off as "Needs settings".
 */
const spoilSecret = (stack: PluginStack, name: string) =>
  stack.sql(
    `update plugin_secrets set value = overlay(value placing case when substr(value, length(value) - 4, 1) = 'A' then 'B' else 'A' end from length(value) - 4 for 1)
     where key = 'apiKey' and installed_plugin_id = (select id from installed_plugins where name = $1)`,
    [name],
  );

describe('a plugin held off as "Needs settings"', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addListener(folder, 'keyed', {
      settings: [{ key: 'apiKey', type: 'secret', label: 'API key', required: true }],
    });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const saveApiKey = async (apiKey: string) => {
    const saved = await callPlugin(stack.url, stack.cookie, 'PATCH', 'keyed/settings', {
      settings: { apiKey },
    });
    expect(saved.status).toBe(200);
    return saved.body;
  };

  const spoilApiKey = () => spoilSecret(stack, 'keyed');

  const heardAbout = () => heardBy(workerLog, 'keyed').map(({ event }) => event.subject.id);

  it('drops its events while its required secret can’t be unlocked, and hears again once it is saved', async () => {
    expect((await steps.post('keyed/install')).status).toBe(200);
    await saveApiKey('sk-live-1234');
    await steps.turnOn('keyed');
    const whileSet = await steps.upload('While set.txt');
    await waitUntil(() => {
      expect(heardAbout()).toContain(whileSet);
    });

    await spoilApiKey();
    const whileHeldOff = await steps.upload('While held off.txt');

    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', whileHeldOff, 'plugin:keyed')).toMatchObject({
        state: 'dropped',
      });
    });
    expect(heardAbout()).not.toContain(whileHeldOff);

    const saved = await saveApiKey('sk-live-5678');
    expect(saved.missingRequired).toEqual([]);
    const backAgain = await steps.upload('Back again.txt');

    await waitUntil(() => {
      expect(heardAbout()).toContain(backAgain);
    });
    // Never replayed: the event dropped while it was held off stays dropped.
    expect(heardAbout()).not.toContain(whileHeldOff);
  });
});

describe('a job run held off as "Needs settings"', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addSettingsCheck(folder, { jobs: [{ key: 'check', label: 'Check' }] });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const values = { signature: 'Ann', apiKey: 'sk-live-1234' };

  /** Starts a run of the job `check` as an event handler would, queued at once. */
  const startCheckRun = async () => {
    const [row] = await stack.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how)
       select organization_id, id, name, 'check', '{}', 'event' from installed_plugins where name = 'settings-check'
       returning id`,
    );
    const runId = String(row?.id);
    expect(
      await stack.api.get(PluginJobQueues, { strict: false }).add('settings-check', runId),
    ).toBe(true);
    return runId;
  };

  const stateOf = async (runId: string) =>
    (await stack.sql('select state from plugin_job_runs where id = $1', [runId]))[0]?.state;

  const checksRun = () => reportsOf(workerLog).filter(({ run }) => run === 'job check').length;

  it('waits while its required secret can’t be unlocked, and runs once the secret is saved again', async () => {
    expect((await steps.post('settings-check/install')).status).toBe(200);
    expect((await saveSettings(stack.url, stack.cookie, values)).status).toBe(200);
    await steps.turnOn('settings-check', []);
    await spoilSecret(stack, 'settings-check');

    const runId = await startCheckRun();
    // The worker took the run off the queue and left it waiting, without running its item.
    await waitUntil(async () => {
      const queued = await stack.api
        .get(PluginJobQueues, { strict: false })
        .queuedRuns('settings-check');
      expect(queued.has(runId)).toBe(false);
    });
    expect(await stateOf(runId)).toBe('waiting');
    expect(checksRun()).toBe(0);

    const saved = await saveSettings(stack.url, stack.cookie, { apiKey: 'sk-live-5678' });
    expect(saved.body.missingRequired).toEqual([]);

    await waitUntil(async () => {
      expect(await stateOf(runId)).toBe('finished');
    });
    expect(checksRun()).toBe(1);
  });
});
