import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postPlugin, startPluginStack, type PluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import {
  addSettingsCheck,
  saveSettings,
  settingsOf,
  valuesOf,
} from '../testing/settings-check-plugin.js';
import { readAuditLog, readEntriesWithEvents } from '../testing/audit.js';

/** The settings check plugin's settings as a read answers them before anything is saved. */
const untouched = [
  {
    key: 'greeting',
    type: 'text',
    label: 'Greeting',
    help: 'How the plugin greets you.',
    required: false,
    default: 'Hello',
    minLength: 2,
    maxLength: 20,
    pattern: '^[A-Z]',
    patternMessage: 'Start the greeting with a capital letter',
    multiline: false,
    value: null,
  },
  {
    key: 'signature',
    type: 'text',
    label: 'Signature',
    help: null,
    required: true,
    default: null,
    minLength: null,
    maxLength: null,
    pattern: null,
    patternMessage: null,
    multiline: true,
    value: null,
  },
  {
    key: 'pages',
    type: 'number',
    label: 'Pages',
    help: null,
    required: true,
    default: 20,
    min: 10,
    max: 100,
    integer: true,
    value: null,
  },
  {
    key: 'ratio',
    type: 'number',
    label: 'Ratio',
    help: null,
    required: false,
    default: null,
    min: null,
    max: null,
    integer: false,
    value: null,
  },
  {
    key: 'loud',
    type: 'toggle',
    label: 'Loud',
    help: null,
    required: false,
    default: false,
    value: null,
  },
  {
    key: 'language',
    type: 'select',
    label: 'Language',
    help: null,
    required: false,
    default: 'en',
    options: [
      { value: 'en', label: 'English' },
      { value: 'de', label: 'German' },
    ],
    value: null,
  },
  ...[
    { key: 'apiKey', label: 'API key', required: true },
    { key: 'webhookToken', label: 'Webhook token', required: false },
  ].map((secret) => ({
    ...secret,
    type: 'secret',
    help: null,
    state: 'notSet',
    setAt: null,
    setBy: null,
  })),
];

describe('GET and PATCH /api/v1/plugins/:name/settings', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  beforeAll(async () => {
    await addSettingsCheck(folder);
    stack = await startPluginStack({ folder });
    expect((await postPlugin(stack.url, stack.cookie, 'settings-check/install')).status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const read = () => settingsOf(stack.url, stack.cookie);
  const save = (settings: Record<string, unknown>) =>
    saveSettings(stack.url, stack.cookie, settings);

  it('reads the settings in manifest order, each value apart from its default', async () => {
    expect(await read()).toEqual({
      status: 200,
      body: { missingRequired: ['signature', 'apiKey'], settings: untouched },
    });
  });

  it('saves what is sent, keeps what is left out, and answers as a fresh read', async () => {
    const first = await save({ greeting: 'Hi there', signature: 'Ann', loud: true, ratio: 0.5 });
    const saved = await save({ pages: 30, language: 'de', ratio: null });

    expect(saved).toEqual(await read());
    expect(saved.body).toMatchObject({ missingRequired: ['apiKey'] });
    expect(valuesOf(first.body)).toEqual({
      greeting: 'Hi there',
      signature: 'Ann',
      pages: null,
      ratio: 0.5,
      loud: true,
      language: null,
    });
    expect(valuesOf(saved.body)).toEqual({
      greeting: 'Hi there',
      signature: 'Ann',
      pages: 30,
      ratio: null,
      loud: true,
      language: 'de',
    });
  });

  it('clears a value back to its default with null or blank text', async () => {
    const cleared = await save({ greeting: '   ', pages: null });

    expect(valuesOf(cleared.body)).toMatchObject({ greeting: null, pages: null });
    // Pages is required, but its default fills it.
    expect(cleared.body).toMatchObject({ missingRequired: ['apiKey'] });
  });

  it('refuses a save with bad values in one answer listing each by its label, saving none', async () => {
    const before = await read();

    const refused = await save({
      greeting: 'hello',
      signature: null,
      pages: 5,
      ratio: 'half',
      loud: 'yes',
      language: 'fr',
      colour: 'red',
    });

    expect(refused).toEqual({
      status: 400,
      body: expect.objectContaining({
        code: 'validation_failed',
        errors: [
          { field: 'settings.greeting', message: 'Start the greeting with a capital letter' },
          { field: 'settings.signature', message: 'Signature can’t be left empty' },
          { field: 'settings.pages', message: 'Pages must be at least 10' },
          { field: 'settings.ratio', message: 'Ratio must be a number' },
          { field: 'settings.loud', message: 'Loud must be on or off' },
          { field: 'settings.language', message: 'Language must be one of English, German' },
          { field: 'settings.colour', message: '"colour" is not a setting of this plugin' },
        ],
      }) as unknown,
    });
    expect(await save({ greeting: 'Hey', signature: ' ' })).toMatchObject({
      status: 400,
      body: { errors: [{ field: 'settings.signature' }] },
    });
    expect(await read()).toEqual(before);
  });

  it('records each real change by key, with its label and stored value before and after', async () => {
    const before = (await readAuditLog(stack.url, stack.cookie)).length;
    await save({ signature: 'Ann Lee', pages: 40, loud: false, greeting: null, ratio: null });
    await save({ signature: 'Ann Lee', pages: 40 });

    const entries = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.settings_changed');

    expect(entries[0]).toMatchObject({
      activity: 'plugin.settings_changed',
      doer: { kind: 'person', userId: stack.owner.userId },
      subject: { kind: 'plugin', id: 'settings-check', name: 'Settings check' },
      details: {
        signature: { label: 'Signature', from: 'Ann', to: 'Ann Lee' },
        pages: { label: 'Pages', from: null, to: 40 },
        loud: { label: 'Loud', from: true, to: false },
      },
    });
    // Greeting and Ratio were at their defaults already, and the second save changed nothing.
    expect(Object.keys(entries[0]?.details ?? {}).sort()).toEqual(['loud', 'pages', 'signature']);
    expect((await readAuditLog(stack.url, stack.cookie)).length).toBe(before + 1);
  });

  it('sends no event for a settings change', async () => {
    const entries = await readEntriesWithEvents(
      stack.url,
      stack.cookie,
      'activity=plugin.settings_changed',
    );

    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every(({ event }) => event === null)).toBe(true);
  });
});
