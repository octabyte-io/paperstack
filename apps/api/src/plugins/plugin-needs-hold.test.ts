import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { addOtherOrganization } from '../testing/documents.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { callPlugin, type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addSettingsReporter, reportsOf } from '../testing/settings-check-plugin.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { PluginTokens } from './plugin-tokens.js';

// The "Needs <plugin>" hold seen from outside (ADR 0112), live: the real api and worker. OCR has a
// required setting; AI needs OCR and Summaries needs AI. When OCR goes to "Needs settings", AI and
// Summaries are held off down the chain, and they come back by themselves once OCR's setting is
// saved again. Other Co has the same plugins, set up its own way, and is never touched.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

const language = { key: 'language', type: 'text', label: 'Language', required: true };

describe('a dependent plugin held off while a plugin it needs isn’t running', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  let other: { organizationId: string; userId: string };
  let aiToken: string;
  let summariesToken: string;
  let otherAiToken: string;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addSettingsReporter(folder, 'ocr', {
      displayName: 'OCR',
      version: '1.2.0',
      settings: [language],
    });
    await addSettingsReporter(folder, 'smart', {
      displayName: 'AI',
      scopes: ['documents:read'],
      events: ['document.created'],
      requires: { ocr: '>=1.2.0' },
      jobs: [{ key: 'check', label: 'Check' }],
      commands: [{ key: 'check-now', label: 'Check now', description: 'Checks.', job: 'check' }],
    });
    await addSettingsReporter(folder, 'summaries', {
      scopes: ['documents:read'],
      events: ['document.created'],
      requires: { smart: '*' },
    });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
    other = await addOtherOrganization(stack.databaseUrl);

    expect((await steps.post('ocr/install')).status).toBe(200);
    await saveLanguage('en');
    await steps.turnOn('ocr', []);
    await steps.turnOn('smart');
    await steps.turnOn('summaries');
    aiToken = await addPluginToken(stack, { name: 'smart' });
    summariesToken = await addPluginToken(stack, { name: 'summaries' });

    // Other Co has all three on, OCR's setting saved its own way.
    for (const [name, version] of [
      ['ocr', '1.2.0'],
      ['smart', '1.0.0'],
      ['summaries', '1.0.0'],
    ] as const) {
      await stack.sql(
        `insert into installed_plugins (organization_id, name, version, installed_by, enabled,
                                        switched_by, switched_at, approved_scopes)
         values ($1, $2, $3, $4, true, $4, now(), '{documents:read}')`,
        [other.organizationId, name, version, other.userId],
      );
    }
    await stack.sql(
      `insert into plugin_settings (installed_plugin_id, key, value)
       select id, 'language', '"fr"' from installed_plugins where organization_id = $1 and name = 'ocr'`,
      [other.organizationId],
    );
    otherAiToken = await stack.api.get(PluginTokens).make(other.organizationId, 'smart');
  });

  afterAll(async () => {
    await stack.stop();
  });

  async function saveLanguage(value: string) {
    const saved = await callPlugin(stack.url, stack.cookie, 'PATCH', 'ocr/settings', {
      settings: { language: value },
    });
    expect(saved.status).toBe(200);
  }

  /** Empties OCR's required setting in Acme Docs straight in the database: it is "Needs settings". */
  const emptyLanguage = () =>
    stack.sql(
      `delete from plugin_settings where key = 'language' and installed_plugin_id =
         (select id from installed_plugins where name = 'ocr' and organization_id = $1)`,
      [stack.owner.organizationId],
    );

  const heardBy = (name: string) =>
    reportsOf(workerLog, name)
      .map(({ run }) => run)
      .filter((run) => run.startsWith('event '))
      .map((run) => run.slice('event '.length));

  const hooksOf = (name: string) =>
    reportsOf(workerLog, name)
      .map(({ run }) => run)
      .filter((run) => run.startsWith('on'));

  const documentsStatus = async (token: string) =>
    (await fetch(`${stack.url}/api/v1/documents`, { headers: bearer(token) })).status;

  /** What Acme Docs' plugin list says of plugin `name`. */
  const listed = async (name: string) => {
    const response = await fetch(`${stack.url}/api/v1/plugins`, {
      headers: { cookie: stack.cookie },
    });
    const { plugins } = (await response.json()) as { plugins: { name: string }[] };
    return plugins.find((plugin) => plugin.name === name);
  };

  /** Starts a run of AI's job `check` as an event handler would, queued at once. */
  const startCheckRun = async () => {
    const [row] = await stack.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how)
       select organization_id, id, name, 'check', '{}', 'event' from installed_plugins
       where name = 'smart' and organization_id = $1
       returning id`,
      [stack.owner.organizationId],
    );
    const runId = String(row?.id);
    expect(await stack.api.get(PluginJobQueues, { strict: false }).add('smart', runId)).toBe(true);
    return runId;
  };

  const stateOf = async (runId: string) =>
    (await stack.sql('select state from plugin_job_runs where id = $1', [runId]))[0]?.state;

  const checksRun = () => reportsOf(workerLog, 'smart').filter(({ run }) => run === 'job check');

  /** What is written about AI and Summaries: entries and events naming either. */
  const writtenAboutDependents = async () => ({
    entries: await stack.sql(
      `select id from audit_entries where subject_id in ('smart', 'summaries') order by id`,
    ),
    events: await stack.sql(
      `select id from events where subject_id in ('smart', 'summaries') order by id`,
    ),
  });

  let whileHeldOff: string;
  let waitingRun: string;
  let writtenBefore: Awaited<ReturnType<typeof writtenAboutDependents>>;

  it('runs every dependent while the needed plugin runs', async () => {
    const whileRunning = await steps.upload('While running.txt');

    await waitUntil(() => {
      expect(heardBy('smart')).toContain(whileRunning);
      expect(heardBy('summaries')).toContain(whileRunning);
    });
    expect(await documentsStatus(aiToken)).toBe(200);
    expect(await documentsStatus(summariesToken)).toBe(200);
  });

  it('holds off the dependent and its own dependent once the needed plugin needs settings', async () => {
    writtenBefore = await writtenAboutDependents();
    await emptyLanguage();

    expect(await listed('smart')).toMatchObject({
      state: 'enabled',
      unmetNeeds: [
        {
          name: 'ocr',
          displayName: 'OCR',
          range: '>=1.2.0',
          problem: 'held_off',
          version: '1.2.0',
        },
      ],
    });
    expect(await listed('summaries')).toMatchObject({
      state: 'enabled',
      unmetNeeds: [
        { name: 'smart', displayName: 'AI', range: '*', problem: 'held_off', version: '1.0.0' },
      ],
    });

    whileHeldOff = await steps.upload('While held off.txt');
    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', whileHeldOff, 'plugin:smart')).toMatchObject({
        state: 'dropped',
      });
      expect(
        await steps.lineOf('document.uploaded', whileHeldOff, 'plugin:summaries'),
      ).toMatchObject({ state: 'dropped' });
    });
    expect(heardBy('smart')).not.toContain(whileHeldOff);
    expect(heardBy('summaries')).not.toContain(whileHeldOff);
  });

  it('leaves its job items waiting', async () => {
    waitingRun = await startCheckRun();

    await waitUntil(async () => {
      const queued = await stack.api.get(PluginJobQueues, { strict: false }).queuedRuns('smart');
      expect(queued.has(waitingRun)).toBe(false);
    });
    expect(await stateOf(waitingRun)).toBe('waiting');
    expect(checksRun()).toHaveLength(0);
  });

  it('refuses its commands 409 plugin_needs_plugins, naming the plugin it needs and why', async () => {
    const answer = await steps.post('smart/commands/check-now/run');

    expect(answer).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_needs_plugins',
        detail: 'AI can’t run commands until it has OCR >=1.2.0 (it is held off).',
        needs: [
          {
            name: 'ocr',
            displayName: 'OCR',
            range: '>=1.2.0',
            problem: 'held_off',
            version: '1.2.0',
          },
        ],
      },
    });
  });

  it('stops its tokens working, in Acme Docs only', async () => {
    expect(await documentsStatus(aiToken)).toBe(401);
    expect(await documentsStatus(summariesToken)).toBe(401);
    expect(await documentsStatus(otherAiToken)).toBe(200);
  });

  it('brings the dependents back by themselves once the needed plugin’s setting is saved, running no hook and writing nothing for them', async () => {
    await saveLanguage('de');

    await waitUntil(async () => {
      expect(await stateOf(waitingRun)).toBe('finished');
    });
    expect(checksRun()).toHaveLength(1);
    const backAgain = await steps.upload('Back again.txt');
    await waitUntil(() => {
      expect(heardBy('smart')).toContain(backAgain);
      expect(heardBy('summaries')).toContain(backAgain);
    });
    // Never replayed: the event dropped while they were held off stays dropped.
    expect(heardBy('smart')).not.toContain(whileHeldOff);
    expect(await documentsStatus(aiToken)).toBe(200);
    expect(await documentsStatus(summariesToken)).toBe(200);
    expect((await listed('smart')) as unknown).toMatchObject({ state: 'enabled', unmetNeeds: [] });
    expect(hooksOf('smart')).toEqual(['onInstall', 'onEnable']);
    expect(hooksOf('summaries')).toEqual(['onInstall', 'onEnable']);
    expect(await writtenAboutDependents()).toEqual(writtenBefore);
  });

  it('can still turn off and uninstall a held-off dependent, running none of its hooks', async () => {
    await emptyLanguage();

    expect((await steps.post('summaries/disable')).status).toBe(200);
    expect((await steps.post('smart/disable')).status).toBe(200);
    const uninstalled = await callPlugin(stack.url, stack.cookie, 'DELETE', 'summaries');
    expect(uninstalled.status).toBe(204);

    expect(hooksOf('smart')).toEqual(['onInstall', 'onEnable']);
    expect(hooksOf('summaries')).toEqual(['onInstall', 'onEnable']);
    expect(await listed('summaries')).toMatchObject({ state: 'available' });
    expect(await documentsStatus(otherAiToken)).toBe(200);
  });
});
