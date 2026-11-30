import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bearer } from '../testing/access-tokens.js';
import { addDataPlugin, notesTable, type TestMigrations } from '../testing/data-plugins.js';
import { addOtherOrganization } from '../testing/documents.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { callPlugin, type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addSettingsReporter, reportsOf } from '../testing/settings-check-plugin.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';
import { PluginTokens } from './plugin-tokens.js';

// The "Needs <plugin>" hold across a restart, the only way a new version arrives (ADR 0077, ADR
// 0112): the real api and worker, the plugins folder swapped between starts. AI (`smart`) needs
// OCR (`scanner`, which keeps data) >=1.2.0. Each swap that leaves the need unmet holds AI off,
// and a fixed restart brings it back by itself. Other Co has the same plugins, Tagger turned on
// there too, so a need AI gains on Tagger is met there and not in Acme Docs.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

const firstMigrations: TestMigrations = { '0000_notes': [notesTable] };

/** A second migration that fails after a statement that would have succeeded. */
const brokenMigrations: TestMigrations = {
  ...firstMigrations,
  '0001_more_notes': [
    'CREATE TABLE "more_notes" ("id" uuid PRIMARY KEY, "organization_id" uuid NOT NULL);',
    'SELECT 1 / 0;',
  ],
};

const fixedMigrations: TestMigrations = {
  ...firstMigrations,
  '0001_more_notes': [
    'CREATE TABLE "more_notes" ("id" uuid PRIMARY KEY, "organization_id" uuid NOT NULL);',
  ],
};

const smartFields = {
  displayName: 'AI',
  scopes: ['documents:read'],
  events: ['document.created'],
  requires: { scanner: '>=1.2.0' },
  jobs: [{ key: 'check', label: 'Check' }],
  commands: [{ key: 'check-now', label: 'Check now', description: 'Checks.', job: 'check' }],
};

describe('a dependent plugin across a restart that leaves a need unmet', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  let other: { organizationId: string; userId: string };
  const steps = stepsOn(() => stack);

  const addScanner = (version: string, migrations = firstMigrations) =>
    addDataPlugin(folder, 'scanner', migrations, undefined, { displayName: 'OCR', version });
  const addTagger = (fields: Record<string, unknown> = {}) =>
    addSettingsReporter(folder, 'tagger', { displayName: 'Tagger', ...fields });

  beforeAll(async () => {
    await addScanner('1.2.0');
    await addSettingsReporter(folder, 'smart', smartFields);
    await addTagger();
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
    other = await addOtherOrganization(stack.databaseUrl);

    await steps.turnOn('scanner', []);
    await steps.turnOn('smart');

    // Other Co has all three on.
    for (const [name, scopes] of [
      ['scanner', '{}'],
      ['smart', '{documents:read}'],
      ['tagger', '{}'],
    ] as const) {
      await stack.sql(
        `insert into installed_plugins (organization_id, name, version, installed_by, enabled,
                                        switched_by, switched_at, approved_scopes)
         values ($1, $2, '1.0.0', $3, true, $3, now(), $4)`,
        [other.organizationId, name, other.userId, scopes],
      );
    }
    await stack.sql(
      `update installed_plugins set version = '1.2.0' where name = 'scanner' and organization_id = $1`,
      [other.organizationId],
    );
  });

  afterAll(async () => {
    await stack.stop();
  });

  const restart = async () => {
    stack = await stack.restart({ workerLogger: workerLog });
  };

  const heardBy = (name: string) =>
    reportsOf(workerLog, name)
      .filter(({ run }) => run.startsWith('event '))
      .map(({ run }) => run.slice('event '.length));

  /** What Acme Docs' plugin list says of plugin `name`. */
  const listed = async (name: string) => {
    const response = await fetch(`${stack.url}/api/v1/plugins`, {
      headers: { cookie: stack.cookie },
    });
    const { plugins } = (await response.json()) as { plugins: { name: string }[] };
    return plugins.find((plugin) => plugin.name === name);
  };

  const documentsStatus = async (token: string) =>
    (await fetch(`${stack.url}/api/v1/documents`, { headers: bearer(token) })).status;

  const runStateOf = async (runId: string) =>
    (await stack.sql('select state from plugin_job_runs where id = $1', [runId]))[0]?.state;

  const checksRun = () => reportsOf(workerLog, 'smart').filter(({ run }) => run === 'job check');

  /** AI is listed held off for `need` in Acme Docs, and an event arriving now is dropped for it. */
  async function expectHeldOff(need: Record<string, unknown>) {
    expect(await listed('smart')).toMatchObject({ state: 'enabled', unmetNeeds: [need] });
    const whileHeldOff = await steps.upload(`While held off ${String(need.problem)}.txt`);
    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', whileHeldOff, 'plugin:smart')).toMatchObject({
        state: 'dropped',
      });
    });
    expect(heardBy('smart')).not.toContain(whileHeldOff);
  }

  /** AI runs again in Acme Docs: nothing unmet, and it hears an event arriving now. */
  async function expectBack() {
    expect(await listed('smart')).toMatchObject({ state: 'enabled', unmetNeeds: [] });
    const back = await steps.upload('Back.txt');
    await waitUntil(() => {
      expect(heardBy('smart')).toContain(back);
    });
  }

  it('runs the dependent while its need is met', async () => {
    await expectBack();
  });

  it('holds the dependent off when the needed plugin’s folder goes missing, and brings it back after a fixed restart', async () => {
    await folder.remove('scanner');
    await restart();

    await expectHeldOff({
      name: 'scanner',
      displayName: 'OCR',
      range: '>=1.2.0',
      problem: 'missing',
      version: '',
    });

    await addScanner('1.2.0');
    await restart();

    await expectBack();
  });

  it('holds the dependent off when the needed plugin’s folder gets an older version, and brings it back after a fixed restart', async () => {
    await addScanner('1.1.0');
    await restart();

    await expectHeldOff({
      name: 'scanner',
      displayName: 'OCR',
      range: '>=1.2.0',
      problem: 'wrong_version',
      version: '1.1.0',
    });

    await addScanner('1.2.0');
    await restart();

    await expectBack();
  });

  it('runs no event, job item or command of the dependent while the needed plugin’s new version waits to be taken in', async () => {
    // The worker starts on the new folder before the api has taken OCR 1.2.1 in.
    await addScanner('1.2.1');
    stack = await stack.restartWorker({ workerLogger: workerLog });

    const whileWaiting = await steps.upload('While OCR waits.txt');
    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', whileWaiting, 'plugin:smart')).toMatchObject({
        state: 'dropped',
      });
    });
    const command = await steps.post('smart/commands/check-now/run');
    const runId = String(command.body.id);
    // Long enough for a worker to have picked the run's item up, were it let.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await runStateOf(runId)).toBe('waiting');
    expect(checksRun()).toHaveLength(0);
    expect(heardBy('smart')).not.toContain(whileWaiting);

    await restart();

    await waitUntil(async () => {
      expect(await runStateOf(runId)).toBe('finished');
    });
    await expectBack();
  });

  it('holds the dependent off when the needed plugin’s update fails, and brings it back after a fixed restart', async () => {
    await addScanner('1.3.0', brokenMigrations);
    await restart();

    await expectHeldOff({
      name: 'scanner',
      displayName: 'OCR',
      range: '>=1.2.0',
      problem: 'missing',
      version: '',
    });

    await addScanner('1.3.1', fixedMigrations);
    await restart();

    await expectBack();
  });

  let aiToken: string;
  let otherAiToken: string;

  it('takes in a new version that adds an unmet need, then holds it off, and ends its tokens in that organization only', async () => {
    aiToken = await stack.api.get(PluginTokens).make(stack.owner.organizationId, 'smart');
    otherAiToken = await stack.api.get(PluginTokens).make(other.organizationId, 'smart');
    await addSettingsReporter(folder, 'smart', {
      ...smartFields,
      version: '1.1.0',
      requires: { scanner: '>=1.2.0', tagger: '>=1.0.0' },
    });
    await restart();

    expect(await listed('smart')).toMatchObject({
      version: '1.1.0',
      installed: { version: '1.1.0' },
    });
    const versionEntries = await stack.sql(
      `select doer_kind from audit_entries
       where subject_id = 'smart' and activity = 'plugin.version_changed' and organization_id = $1`,
      [stack.owner.organizationId],
    );
    expect(versionEntries).toEqual([{ doer_kind: 'system' }]);
    await expectHeldOff({
      name: 'tagger',
      displayName: 'Tagger',
      range: '>=1.0.0',
      problem: 'not_installed',
      version: '1.0.0',
    });
    expect(await documentsStatus(aiToken)).toBe(401);
    expect(await documentsStatus(otherAiToken)).toBe(200);
  });

  it('brings it back once the need is met, its tokens from before the restart staying ended', async () => {
    await steps.turnOn('tagger', []);

    await expectBack();
    expect(await documentsStatus(aiToken)).toBe(401);
    expect(await documentsStatus(otherAiToken)).toBe(200);
  });

  it('holds off a plugin that needs a member of a loop, and brings it back after a fixed restart', async () => {
    await addTagger({ version: '1.1.0', requires: { looper: '*' } });
    await addSettingsReporter(folder, 'looper', { requires: { tagger: '*' } });
    await restart();

    const response = await callPlugin(stack.url, stack.cookie, 'GET', 'tagger');
    expect(response.body).toMatchObject({
      problems: [expect.stringContaining('Needs itself through')],
    });
    await expectHeldOff({
      name: 'tagger',
      displayName: 'Tagger',
      range: '>=1.0.0',
      problem: 'missing',
      version: '',
    });

    await folder.remove('looper');
    await addTagger();
    await restart();

    await expectBack();
  });
});
