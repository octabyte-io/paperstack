import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { postPlugin, startPluginStack, type PluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import {
  addSettingsCheck,
  addSettingsReporter,
  reportsOf,
  saveSettings,
  type SettingsReport,
} from '../testing/settings-check-plugin.js';
import { addPerson, signIn } from '../testing/users.js';

// `ctx.settings` as plugin code reads it: the real api and worker, the settings check plugin
// logging what its own process was handed each time it runs (secrets only as digests).

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

const apiKey = 'sk-live-acme-5b1e9d7c3a2f4e6d8c0b';
const otherApiKey = 'sk-live-other-0f2e4d6c8b1a3e5d7c9b';

/** Hearing uploads and running a one-item job, besides the settings it always has. */
const workFields = {
  scopes: ['documents:read'],
  events: ['document.created'],
  jobs: [{ key: 'check', label: 'Check' }],
  commands: [{ key: 'check', label: 'Check', description: 'Logs the settings.', job: 'check' }],
};

describe('ctx.settings in the plugin’s own process', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  let other: { organizationId: string; cookie: string };

  beforeAll(async () => {
    await addSettingsCheck(folder, workFields);
    await addSettingsReporter(folder, 'settings-twin', {
      settings: [{ key: 'apiKey', type: 'secret', label: 'API key' }],
    });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    const { organizationId } = await addOtherOrganization(stack.databaseUrl);
    const bo = await addPerson(stack.databaseUrl, organizationId, 'owner', {
      name: 'Bo Chen',
      email: 'bo.owner@example.com',
    });
    other = { organizationId, cookie: await signIn(stack.url, bo) };
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown, cookie = stack.cookie) =>
    postPlugin(stack.url, cookie, path, body);

  /** The settings report of the newest run `run` in `organizationId`, once it is logged. */
  const reportOf = (run: string, organizationId = stack.owner.organizationId, name?: string) =>
    waitUntil(() => {
      const report = reportsOf(workerLog, name)
        .filter((one) => one.run === run && one.organizationId === organizationId)
        .at(-1);
      if (!report) throw new Error(`No report of ${run} yet`);
      return report;
    });

  const reportCount = () => reportsOf(workerLog).length;

  /** Waits for a run logged after `count` reports, matching `run`. */
  const nextReportOf = (count: number, run: string, organizationId = stack.owner.organizationId) =>
    waitUntil(() => {
      const report = reportsOf(workerLog)
        .slice(count)
        .find((one) => one.run === run && one.organizationId === organizationId);
      if (!report) throw new Error(`No new report of ${run} yet`);
      return report;
    });

  const savedValues = {
    greeting: 'Howdy',
    signature: 'Ann',
    pages: 40,
    ratio: 0.5,
    loud: true,
    language: 'de',
    apiKey,
    webhookToken: 'whk-acme-1234567890',
  };

  it('fills in defaults while nothing is saved, leaves the rest missing, and a toggle with neither false', async () => {
    expect((await post('settings-check/install')).status).toBe(200);

    const report = await reportOf('onInstall');
    expect(report.plain).toEqual({
      greeting: { value: 'Hello', type: 'string' },
      pages: { value: 20, type: 'number' },
      loud: { value: false, type: 'boolean' },
      language: { value: 'en', type: 'string' },
    });
    expect(report.keys).toEqual(['greeting', 'language', 'loud', 'pages']);
    expect(report.secrets).toEqual({});
    expect(report.frozen).toBe(true);
  });

  it('hands each hook the saved values, each of its kind’s type, secrets as the real strings', async () => {
    expect((await saveSettings(stack.url, stack.cookie, savedValues)).status).toBe(200);
    await steps.turnOn('settings-check');

    const report = await reportOf('onEnable');
    expect(report.plain).toEqual({
      greeting: { value: 'Howdy', type: 'string' },
      signature: { value: 'Ann', type: 'string' },
      pages: { value: 40, type: 'number' },
      ratio: { value: 0.5, type: 'number' },
      loud: { value: true, type: 'boolean' },
      language: { value: 'de', type: 'string' },
    });
    expect(report.secrets).toEqual({
      apiKey: { sha256: sha256(apiKey), type: 'string' },
      webhookToken: { sha256: sha256('whk-acme-1234567890'), type: 'string' },
    });
  });

  it('shows each secret as [secret] when printed or turned into JSON', async () => {
    const report = await reportOf('onEnable');

    expect(JSON.parse(report.json)).toEqual({
      greeting: 'Howdy',
      signature: 'Ann',
      pages: 40,
      ratio: 0.5,
      loud: true,
      language: 'de',
      apiKey: '[secret]',
      webhookToken: '[secret]',
    });
    expect(report.printed).toContain("apiKey: '[secret]'");
    expect(report.printed).toContain("greeting: 'Howdy'");
    for (const shown of [report.json, report.printed]) {
      expect(shown).not.toContain(apiKey);
      expect(shown).not.toContain('whk-acme');
    }
  });

  it('reads the settings afresh for every event and job run: a save between two runs reaches only the second', async () => {
    const first = await steps.upload('First.txt');
    const before = await reportOf(`event ${first}`);
    expect(before.plain.greeting).toEqual({ value: 'Howdy', type: 'string' });

    expect((await saveSettings(stack.url, stack.cookie, { greeting: 'Hi there' })).status).toBe(
      200,
    );
    const second = await steps.upload('Second.txt');
    const after = await reportOf(`event ${second}`);
    expect(after.plain.greeting).toEqual({ value: 'Hi there', type: 'string' });
    expect((await reportOf(`event ${first}`)).plain.greeting?.value).toBe('Howdy');

    const count = reportCount();
    expect((await post('settings-check/commands/check/run')).status).toBe(200);
    const job = await nextReportOf(count, 'job check');
    expect(job.plain.greeting).toEqual({ value: 'Hi there', type: 'string' });
    expect(job.secrets.apiKey).toEqual({ sha256: sha256(apiKey), type: 'string' });
  });

  it('gives a plugin only its own organization’s secrets, and only its own plugin’s', async () => {
    expect((await post('settings-check/install', undefined, other.cookie)).status).toBe(200);
    expect(
      (
        await saveSettings(stack.url, other.cookie, {
          signature: 'Bo',
          apiKey: otherApiKey,
        })
      ).status,
    ).toBe(200);
    expect(
      (await post('settings-check/enable', { approvedScopes: ['documents:read'] }, other.cookie))
        .status,
    ).toBe(200);

    const theirs = await reportOf('onEnable', other.organizationId);
    expect(theirs.secrets).toEqual({ apiKey: { sha256: sha256(otherApiKey), type: 'string' } });
    expect(theirs.plain.signature).toEqual({ value: 'Bo', type: 'string' });
    expect((await reportOf('onEnable')).secrets.apiKey?.sha256).toBe(sha256(apiKey));

    // The twin has an `apiKey` setting of its own, never filled: it never sees settings-check's.
    expect((await post('settings-twin/install')).status).toBe(200);
    const twin = await reportOf('onInstall', stack.owner.organizationId, 'settings-twin');
    expect(twin.keys).toEqual([]);
    await steps.turnOn('settings-twin', []);
    expect((await reportOf('onEnable', stack.owner.organizationId, 'settings-twin')).keys).toEqual(
      [],
    );
  });

  it('runs on without an optional secret that can’t be unlocked, warning once with its name', async () => {
    // Another organization's value, copied over: bound to its own place, it won't unlock here.
    await stack.sql(
      `update plugin_secrets set value = (
         select s.value from plugin_secrets s join installed_plugins p on p.id = s.installed_plugin_id
         where p.organization_id = $2 and s.key = 'apiKey')
       where key = 'webhookToken' and installed_plugin_id = (
         select id from installed_plugins where organization_id = $1 and name = 'settings-check')`,
      [stack.owner.organizationId, other.organizationId],
    );
    const warningsBefore = workerLog.from('Plugins').length;

    const documentId = await steps.upload('Third.txt');
    const report = await reportOf(`event ${documentId}`);

    expect(report.secrets).toEqual({ apiKey: { sha256: sha256(apiKey), type: 'string' } });
    expect(report.keys).not.toContain('webhookToken');
    const warnings = workerLog
      .from('Plugins')
      .slice(warningsBefore)
      .filter(({ message }) => message.includes('Webhook token'));
    expect(warnings).toEqual([
      {
        level: 'warn',
        message: `The setting Webhook token (webhookToken) of the plugin settings-check in organization ${stack.owner.organizationId} can’t be unlocked, so it runs without it.`,
      },
    ]);
  });

  it('checks each saved value against the manifest before the run: one that no longer fits gives way to the default', async () => {
    await stack.sql(
      `update plugin_settings set value = $2::jsonb
       where key = $1 and installed_plugin_id = (
         select id from installed_plugins where organization_id = $3 and name = 'settings-check')`,
      ['language', JSON.stringify('fr'), stack.owner.organizationId],
    );
    await stack.sql(
      `update plugin_settings set value = $2::jsonb
       where key = $1 and installed_plugin_id = (
         select id from installed_plugins where organization_id = $3 and name = 'settings-check')`,
      ['pages', JSON.stringify('forty'), stack.owner.organizationId],
    );

    const documentId = await steps.upload('Fourth.txt');
    const report: SettingsReport = await reportOf(`event ${documentId}`);

    expect(report.plain.language).toEqual({ value: 'en', type: 'string' });
    expect(report.plain.pages).toEqual({ value: 20, type: 'number' });
  });

  it('tells the admin only that its settings couldn’t be read, keeping why to the worker’s log', async () => {
    expect((await post('settings-twin/disable')).status).toBe(200);
    const errorsBefore = workerLog.from('Plugins').length;
    // The twin has no required setting, so only the worker reads its settings on the way.
    await stack.sql('alter table plugin_settings rename to plugin_settings_away');
    let enabled: Awaited<ReturnType<typeof post>>;
    try {
      enabled = await post('settings-twin/enable', { approvedScopes: [] });
    } finally {
      await stack.sql('alter table plugin_settings_away rename to plugin_settings');
    }

    expect(enabled).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_step_failed',
        detail: 'Settings-twin’s turn-on step failed: Its settings couldn’t be read.',
      },
    });
    const errors = workerLog
      .from('Plugins')
      .slice(errorsBefore)
      .filter(({ level }) => level === 'error');
    expect(errors).toEqual([
      {
        level: 'error',
        message: expect.stringMatching(
          new RegExp(
            // The database's reason, cleaned as every logged error is (ADR 0130): quoted names removed.
            `^The settings of the plugin settings-twin in organization ${stack.owner.organizationId} couldn’t be read\\. Failed query: .* ← error: relation "\\[removed\\]" does not exist$`,
          ),
        ) as string,
      },
    ]);
  });
});
