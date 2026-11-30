import { describe, expect, it } from 'vitest';

import { definePlugin, type PluginContext } from '../index.js';
import { createTestEnvironment } from './index.js';

/** Logs `line` as a plugin run's work. */
const logged = (ctx: PluginContext, line: string) => {
  ctx.log.info(line);
  return Promise.resolve();
};

/** A plugin that logs each hook it runs and each upload it hears, with its settings. */
const plugin = definePlugin({
  onInstall: (ctx) => logged(ctx, `onInstall ${JSON.stringify(ctx.settings)}`),
  onEnable: (ctx) => logged(ctx, `onEnable ${JSON.stringify(ctx.settings)}`),
  onDisable: (ctx) => logged(ctx, 'onDisable'),
  events: {
    'document.created': (event, ctx) =>
      logged(ctx, `Heard ${event.subject.id} ${JSON.stringify(ctx.settings)}`),
  },
});

const manifest = {
  name: 'lifecycle',
  version: '1.0.0',
  displayName: 'Lifecycle',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: ['document.created'],
};

const withSettings = (settings: readonly object[]) => ({ ...manifest, settings });

const greeting = { key: 'greeting', type: 'text', label: 'Greeting', default: 'Hello' };
const pages = { key: 'pages', type: 'number', label: 'Pages', min: 1 };
const loud = { key: 'loud', type: 'toggle', label: 'Loud' };
const apiKey = { key: 'apiKey', type: 'secret', label: 'API key', required: true };
const languages = {
  key: 'languages',
  type: 'multi_select',
  label: 'Languages',
  max: 2,
  default: ['eng'],
  options: [
    { value: 'eng', label: 'English' },
    { value: 'deu', label: 'German' },
    { value: 'fra', label: 'French' },
  ],
};

const file = (name = 'Invoice.pdf') => new File(['%PDF-1.7'], name, { type: 'application/pdf' });

const messages = (log: readonly { message: string }[]) => log.map(({ message }) => message);

describe('turning the plugin on and off', () => {
  it('leaves the plugin installed but off with `enabled: false`, until enable() runs onEnable once', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest, enabled: false });

    expect(ps.plugin.state).toBe('off');
    await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();
    expect(messages(ps.log)).toEqual(['onInstall {}']);

    await ps.plugin.enable();
    const { id } = await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();

    expect(ps.plugin.state).toBe('on');
    expect(messages(ps.log)).toEqual(['onInstall {}', 'onEnable {}', `Heard ${id} {}`]);
  });

  it('runs exactly one hook for each of install(), enable() and disable()', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });
    const before = ps.log.length;

    await ps.plugin.disable();
    await ps.plugin.install();
    await ps.plugin.enable();

    expect(messages(ps.log.slice(before))).toEqual(['onDisable', 'onInstall {}', 'onEnable {}']);
  });

  it('hears nothing once turned off, not even what was sent before', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });

    await ps.person.documents.upload({ body: { file: file() } });
    await ps.plugin.disable();
    await ps.settle();

    expect(ps.plugin.state).toBe('off');
    expect(messages(ps.log)).toEqual(['onInstall {}', 'onEnable {}', 'onDisable']);
  });

  it('refuses to turn on a plugin that is on, or off one that is off, as PaperStack does', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest });

    await expect(ps.plugin.enable()).rejects.toThrow('Lifecycle is on already.');
    await ps.plugin.disable();
    await expect(ps.plugin.disable()).rejects.toThrow('Lifecycle is off already.');
  });

  it('stays off when onEnable fails, with the hook’s reason', async () => {
    const failing = definePlugin({
      onEnable: () => Promise.reject(new Error('No connection')),
    });
    await using ps = await createTestEnvironment({
      plugin: failing,
      manifest: { ...manifest, events: [] },
      enabled: false,
    });

    await expect(ps.plugin.enable()).rejects.toThrow('The plugin’s onEnable failed: No connection');
    expect(ps.plugin.state).toBe('off');
  });

  it('turns off even when onDisable fails, saying its clean-up step failed', async () => {
    const failing = definePlugin({
      onDisable: () => Promise.reject(new Error('No connection')),
    });
    await using ps = await createTestEnvironment({
      plugin: failing,
      manifest: { ...manifest, events: [] },
    });

    await expect(ps.plugin.disable()).rejects.toThrow(
      'Turned off, but the plugin’s clean-up step failed: No connection',
    );
    expect(ps.plugin.state).toBe('off');
  });
});

describe('the plugin’s settings', () => {
  it('hands each run the settings given, with defaults filling the gaps', async () => {
    await using ps = await createTestEnvironment({
      plugin,
      manifest: withSettings([greeting, pages, loud]),
      settings: { pages: 3 },
    });

    const { id } = await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();

    expect(messages(ps.log)).toEqual([
      'onInstall {"greeting":"Hello","loud":false}',
      'onEnable {"greeting":"Hello","pages":3,"loud":false}',
      `Heard ${id} {"greeting":"Hello","pages":3,"loud":false}`,
    ]);
  });

  it('fails at once on a setting of the wrong type or a key the manifest doesn’t list', async () => {
    const start = (settings: Record<string, never>) =>
      createTestEnvironment({ plugin, manifest: withSettings([greeting, pages]), settings });

    await expect(start({ pages: '3' as never })).rejects.toThrow(
      'The plugin’s settings can’t be saved: Pages must be a number',
    );
    await expect(start({ colour: 'red' as never })).rejects.toThrow(
      'The plugin’s settings can’t be saved: "colour" is not a setting of this plugin',
    );
    await expect(start({ pages: 0 as never })).rejects.toThrow('Pages must be at least 1');
  });

  it('holds the plugin off as needs_settings while a required setting is missing', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest: withSettings([apiKey]) });

    await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();

    expect(ps.plugin.state).toBe('needs_settings');
    expect(messages(ps.log)).toEqual(['onInstall {}']);
  });

  it('refuses to turn on a plugin that needs settings, naming them', async () => {
    await using ps = await createTestEnvironment({
      plugin,
      manifest: withSettings([apiKey]),
      enabled: false,
    });

    await expect(ps.plugin.enable()).rejects.toThrow('Fill in API key first.');
    expect(ps.plugin.state).toBe('off');
  });

  it('brings a plugin held off back by itself once its settings are saved', async () => {
    await using ps = await createTestEnvironment({ plugin, manifest: withSettings([apiKey]) });
    await ps.person.documents.upload({ body: { file: file() } });

    await ps.plugin.saveSettings({ apiKey: 'sk-1' });
    const { id } = await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();

    expect(ps.plugin.state).toBe('on');
    expect(messages(ps.log)).toEqual(['onInstall {}', `Heard ${id} {"apiKey":"[secret]"}`]);
  });

  it('hands the next run the settings saved with saveSettings(), null clearing one', async () => {
    await using ps = await createTestEnvironment({
      plugin,
      manifest: withSettings([greeting, pages]),
      settings: { greeting: 'Hi', pages: 2 },
    });

    await ps.plugin.saveSettings({ greeting: null, pages: 5 });
    const { id } = await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();

    expect(ps.log.at(-1)?.message).toBe(`Heard ${id} {"greeting":"Hello","pages":5}`);
    await expect(ps.plugin.saveSettings({ pages: 'many' })).rejects.toThrow(
      'Pages must be a number',
    );
  });

  it('shows a secret as [secret] in the plugin’s log, while the plugin reads it whole', async () => {
    const leaky = definePlugin<{ apiKey: string }>({
      events: {
        'document.created': (_, ctx) => {
          ctx.log.warn(`Using ${ctx.settings.apiKey} (${String(ctx.settings.apiKey.length)})`);
          return Promise.reject(new Error(`Refused ${ctx.settings.apiKey}`));
        },
      },
    });
    await using ps = await createTestEnvironment({
      plugin: leaky,
      manifest: withSettings([apiKey]),
      settings: { apiKey: 'sk-live-5b1e' },
    });

    await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();

    expect(ps.log[0]).toEqual({ level: 'warn', message: 'Using [secret] (12)' });
    expect(ps.failedEvents[0]?.error).toBe('Refused [secret]');
  });

  it('saves a choices list in the options’ order and hands it to the next run as a list', async () => {
    await using ps = await createTestEnvironment({
      plugin,
      manifest: withSettings([languages]),
      settings: { languages: ['fra', 'eng'] },
    });

    const first = await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();
    await ps.plugin.saveSettings({ languages: [] });
    const second = await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();
    await ps.plugin.saveSettings({ languages: null });
    const third = await ps.person.documents.upload({ body: { file: file() } });
    await ps.settle();

    expect(messages(ps.log).slice(-3)).toEqual([
      `Heard ${first.id} {"languages":["eng","fra"]}`,
      `Heard ${second.id} {"languages":[]}`,
      `Heard ${third.id} {"languages":["eng"]}`,
    ]);
    await expect(ps.plugin.saveSettings({ languages: ['eng', 'deu', 'fra'] })).rejects.toThrow(
      'The plugin’s settings can’t be saved: Languages can have at most 2 ticked',
    );
  });

  it('holds the plugin off while a required choices setting with no default has nothing ticked', async () => {
    const needed = { ...languages, required: true, default: undefined };
    await using ps = await createTestEnvironment({ plugin, manifest: withSettings([needed]) });

    expect(ps.plugin.state).toBe('needs_settings');
    await expect(ps.plugin.saveSettings({ languages: [] })).rejects.toThrow(
      'Languages needs at least one ticked',
    );
    await ps.plugin.saveSettings({ languages: ['deu'] });
    expect(ps.plugin.state).toBe('on');
  });
});
