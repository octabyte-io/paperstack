import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { postPlugin, startPluginStack, type PluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import {
  addSettingsCheck,
  reportsOf,
  saveSettings,
  settingsOf,
  valuesOf,
} from '../testing/settings-check-plugin.js';

// The pick-several `multi_select` setting (ADR 0113) over HTTP, on the settings check plugin given a
// list of multi_select settings: saved and answered as a list in the options' order, refused in the
// API's words, recorded as lists, holding the plugin as "Needs settings" while a required one has
// nothing ticked, and handed to a run with the items an upgrade dropped left out.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

const options = (...values: string[]) =>
  values.map((value) => ({ value, label: value.toUpperCase() }));

const languages = {
  key: 'languages',
  type: 'multi_select',
  label: 'Languages',
  help: 'The languages your documents are written in.',
  max: 2,
  default: ['eng'],
  options: [
    { value: 'eng', label: 'English' },
    { value: 'deu', label: 'German' },
    { value: 'fra', label: 'French' },
  ],
};

/** The first version's multi_select settings: one optional with a default, one required without. */
const firstSettings = [
  languages,
  {
    key: 'topics',
    type: 'multi_select',
    label: 'Topics',
    required: true,
    options: options('a', 'b'),
  },
  {
    key: 'extras',
    type: 'multi_select',
    label: 'Extras',
    default: ['y'],
    options: options('x', 'y'),
  },
];

/** The next version's: French and the extra "x" are no longer options. */
const nextSettings = [
  { ...languages, options: languages.options.filter(({ value }) => value !== 'fra') },
  firstSettings[1],
  { ...firstSettings[2], options: options('y') },
];

describe('a multi_select setting over HTTP', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;

  beforeAll(async () => {
    await addSettingsCheck(folder, { version: '1.0.0', settings: firstSettings });
    await folder.add('bad-choices', {
      manifest: testManifest('bad-choices', {
        settings: [
          { key: 'tags', type: 'multi_select', label: 'Tags', max: 3, options: options('a') },
        ],
      }),
    });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    expect((await post('settings-check/install')).status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);
  const read = () => settingsOf(stack.url, stack.cookie);
  const save = (settings: Record<string, unknown>) =>
    saveSettings(stack.url, stack.cookie, settings);
  const enable = () => post('settings-check/enable', { approvedScopes: [] });

  /** The newest onEnable report logged after `count` reports. */
  const nextOnEnable = (count: number) =>
    waitUntil(() => {
      const report = reportsOf(workerLog)
        .slice(count)
        .find(({ run }) => run === 'onEnable');
      if (!report) throw new Error('No new onEnable report yet');
      return report;
    });

  it('answers a multi_select setting with its options, max and default list, nothing saved yet', async () => {
    const { status, body } = await read();

    expect(status).toBe(200);
    expect(body.missingRequired).toEqual(['topics']);
    expect((body.settings as unknown[])[0]).toEqual({
      key: 'languages',
      type: 'multi_select',
      label: 'Languages',
      help: 'The languages your documents are written in.',
      required: false,
      default: ['eng'],
      max: 2,
      options: languages.options,
      value: null,
    });
  });

  it('refuses turning the plugin on while a required multi_select setting has nothing ticked', async () => {
    expect(await enable()).toMatchObject({
      status: 409,
      body: { code: 'plugin_needs_settings', settings: ['topics'] },
    });
  });

  it('saves a list in the options’ order, whatever order it was sent in', async () => {
    const saved = await save({ languages: ['fra', 'eng'], topics: ['b', 'a'] });

    expect(saved.status).toBe(200);
    expect(valuesOf(saved.body)).toMatchObject({ languages: ['eng', 'fra'], topics: ['a', 'b'] });
    expect(saved.body.missingRequired).toEqual([]);
    expect(await read()).toEqual(saved);
  });

  it.each([
    [
      'an item that isn’t an option',
      ['eng', 'pol'],
      'Languages can’t hold "pol": pick from English, German, French',
    ],
    ['an item twice', ['deu', 'deu'], 'Languages lists "deu" twice'],
    ['more than max', ['eng', 'deu', 'fra'], 'Languages can have at most 2 ticked'],
  ])('refuses %s under settings.<key>, saving nothing', async (_, value, message) => {
    const before = await read();

    expect(await save({ languages: value, topics: [] })).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [
          { field: 'settings.languages', message },
          { field: 'settings.topics', message: 'Topics needs at least one ticked' },
        ],
      },
    });
    expect(await read()).toEqual(before);
  });

  it('saves an empty list as none ticked, and null as back to the default', async () => {
    const none = await save({ languages: [] });
    expect(valuesOf(none.body)).toMatchObject({ languages: [] });

    const reset = await save({ languages: null });
    expect(valuesOf(reset.body)).toMatchObject({ languages: null });
  });

  it('records the lists before and after, null for the default', async () => {
    await save({ languages: ['deu'] });
    await save({ languages: null, topics: ['b'] });

    const entries = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.settings_changed');

    expect(entries[1]).toMatchObject({
      details: { languages: { label: 'Languages', from: null, to: ['deu'] } },
    });
    expect(entries[0]).toMatchObject({
      details: {
        languages: { label: 'Languages', from: ['deu'], to: null },
        topics: { label: 'Topics', from: ['a', 'b'], to: ['b'] },
      },
    });
  });

  it('shows "Needs settings" for a required list saved empty, as by an older version', async () => {
    await stack.sql(
      `update plugin_settings set value = '[]'::jsonb where key = 'topics'
       and installed_plugin_id in (select id from installed_plugins where name = 'settings-check')`,
    );

    expect((await read()).body.missingRequired).toEqual(['topics']);
    expect(await enable()).toMatchObject({ status: 409, body: { settings: ['topics'] } });
    expect((await save({ topics: ['a'] })).status).toBe(200);
  });

  it('hands a run the saved items an upgrade kept, the default when none are left, leaving the saved rows as they were', async () => {
    expect((await save({ languages: ['deu', 'fra'], extras: ['x'] })).status).toBe(200);
    await addSettingsCheck(folder, { version: '1.1.0', settings: nextSettings });
    stack = await stack.restart({ workerLogger: workerLog });
    const count = reportsOf(workerLog).length;

    expect((await enable()).status).toBe(200);

    const report = await nextOnEnable(count);
    expect(report.plain).toEqual({
      languages: { value: ['deu'], type: 'object' },
      topics: { value: ['a'], type: 'object' },
      extras: { value: ['y'], type: 'object' },
    });
    expect(valuesOf((await read()).body)).toEqual({
      languages: ['deu', 'fra'],
      topics: ['a'],
      extras: ['x'],
    });
  });

  it('can’t install a plugin with a bad multi_select setting, showing it as can’t be read with the problem', async () => {
    expect(await post('bad-choices/install')).toMatchObject({
      status: 404,
      body: { code: 'plugin_not_found' },
    });
    const list = await fetch(`${stack.url}/api/v1/plugins`, { headers: { cookie: stack.cookie } });
    const { unreadable } = (await list.json()) as { unreadable: unknown[] };

    expect(unreadable).toContainEqual({
      folder: 'bad-choices',
      problems: ['Setting `tags`: max 3 is above the number of options, 1'],
    });
  });
});
