import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { ctrlC, runCommand } from '../testing/fake-terminal.js';
import {
  callPlugin,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { testManifest, TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { addPerson } from '../testing/users.js';

// `paperstack plugin settings` against the real api and worker, through the api's local-only door.
// Acme Docs has Ann Lee (Owner), Sara Khan (Admin) and Max Roe (Member). Each test reads or
// changes a plugin of its own, installed through the web first, all with the same settings list:
// a required text with no default, a number, a toggle, a choice and a secret.

/** One setting of every kind but a pick-several list. */
const settings = [
  { key: 'signature', type: 'text', label: 'Signature', required: true },
  { key: 'pages', type: 'number', label: 'Pages', default: 10, min: 1, max: 50, integer: true },
  { key: 'notify', type: 'toggle', label: 'Notify', default: false },
  {
    key: 'mode',
    type: 'select',
    label: 'Mode',
    default: 'fast',
    options: [
      { value: 'fast', label: 'Fast' },
      { value: 'careful', label: 'Careful' },
    ],
  },
  { key: 'apiKey', type: 'secret', label: 'API key' },
];

/** A pick-several list, for the plugin that tests it on its own. */
const pickSeveral = [
  {
    key: 'tags',
    type: 'multi_select',
    label: 'Tags',
    default: ['invoice'],
    options: [
      { value: 'invoice', label: 'Invoice' },
      { value: 'receipt', label: 'Receipt' },
      { value: 'letter', label: 'Letter' },
    ],
  },
];

describe('paperstack plugin settings', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const sara = 'sara@example.com';
  const max = 'max@example.com';
  const installed = [
    'st-show',
    'st-set',
    'st-toggle',
    'st-reset',
    'st-bad',
    'st-json',
    'st-who',
    'st-stdin',
    'st-prompt',
  ];
  const apiLog = new RecordingLogger();

  beforeAll(async () => {
    for (const name of [...installed, 'st-absent']) {
      await folder.add(name, { manifest: testManifest(name, { settings }) });
    }
    await folder.add('st-choices', {
      manifest: testManifest('st-choices', { settings: pickSeveral }),
    });
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      apiLogger: apiLog,
    });
    const { organizationId } = stack.owner;
    await addPerson(stack.databaseUrl, organizationId, 'admin', { name: 'Sara Khan', email: sara });
    await addPerson(stack.databaseUrl, organizationId, 'member', { name: 'Max Roe', email: max });
    for (const name of [...installed, 'st-choices']) {
      expect((await postPlugin(stack.url, stack.cookie, `${name}/install`)).status).toBe(200);
    }
  });

  afterAll(async () => {
    await stack.stop();
  });

  const run = (name: string, ...flags: string[]) =>
    runCommand(['plugin', 'settings', name, ...flags], stack.commandEnv);

  /** The plugin's settings as Settings → Plugins gets them. */
  const webSettings = async (name: string) =>
    (await callPlugin(stack.url, stack.cookie, 'GET', `${name}/settings`)).body;

  /** The saved value of setting `key` of plugin `name`, as Settings → Plugins gets it. */
  const webValue = async (name: string, key: string) =>
    ((await webSettings(name)).settings as { key: string; value?: unknown }[]).find(
      (setting) => setting.key === key,
    )?.value;

  /** Saves `values` as Settings → Plugins does, as Ann Lee. */
  const webSave = (name: string, values: Record<string, unknown>) =>
    callPlugin(stack.url, stack.cookie, 'PATCH', `${name}/settings`, { settings: values });

  /** The `plugin.settings_changed` entries of plugin `name`, newest first. */
  const changesOf = async (name: string) =>
    (await readAuditLog(stack.url, stack.cookie, 'activity=plugin.settings_changed')).filter(
      ({ subject }) => subject.id === name,
    );

  it('shows a table of every setting, the default marked, a secret only as who set it and when, then what it needs', async () => {
    expect((await webSave('st-show', { pages: 20, apiKey: 'sk-live-1234' })).status).toBe(200);
    const today = new Date().toISOString().slice(0, 10);

    const ran = await run('st-show');

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out.map((line) => line.split(/ {3,}/))).toEqual([
      ['KEY', 'LABEL', 'VALUE'],
      ['signature', 'Signature', '-'],
      ['pages', 'Pages', '20'],
      ['notify', 'Notify', 'off (default)'],
      ['mode', 'Mode', 'fast (default)'],
      ['apiKey', 'API key', `set by Ann@Example.com on ${today}`],
      [''],
      ['Needs settings: signature'],
    ]);
    expect(ran.out.join('\n')).not.toContain('sk-live');
    expect(ran.out.join('\n')).not.toContain('1234');
  });

  it('shows a secret never set as not set', async () => {
    const ran = await run('st-who');

    expect(ran.out.find((line) => line.startsWith('apiKey'))?.split(/ {3,}/)).toEqual([
      'apiKey',
      'API key',
      'not set',
    ]);
  });

  it('with --set saves text, a number and a choice in one save, for the person --as names, marked via the command line', async () => {
    const ran = await run(
      'st-set',
      '--set',
      'signature=Best, Sara',
      '--set=pages=25',
      '--set',
      'mode=careful',
      '--as',
      sara,
    );

    expect(ran).toEqual({
      code: 0,
      out: ['Saved 3 settings of st-set: signature, pages, mode.'],
      err: [],
    });
    expect(await webSettings('st-set')).toMatchObject({
      missingRequired: [],
      settings: [
        { key: 'signature', value: 'Best, Sara' },
        { key: 'pages', value: 25 },
        { key: 'notify', value: null },
        { key: 'mode', value: 'careful' },
        { key: 'apiKey', state: 'notSet' },
      ],
    });
    const [entry, ...more] = await changesOf('st-set');
    expect(more).toEqual([]);
    expect(entry).toMatchObject({
      doer: { kind: 'person', name: 'Sara Khan', email: sara },
      ip: null,
      userAgent: null,
      fromCommandLine: true,
      details: {
        signature: { label: 'Signature', from: null, to: 'Best, Sara' },
        pages: { label: 'Pages', from: null, to: 25 },
        mode: { label: 'Mode', from: null, to: 'careful' },
      },
    });
  });

  it('takes a toggle as on/off, true/false or yes/no, in any case, and warns of what it still needs', async () => {
    const spellings: [string, boolean][] = [
      ['on', true],
      ['off', false],
      ['TRUE', true],
      ['false', false],
      ['yes', true],
      ['No', false],
    ];
    for (const [typed, value] of spellings) {
      const ran = await run('st-toggle', '--set', `notify=${typed}`, '--as', sara);

      expect(ran).toEqual({
        code: 0,
        out: ['Saved 1 setting of st-toggle: notify.'],
        err: ['warning: Needs settings: signature.'],
      });
      expect(await webValue('st-toggle', 'notify')).toBe(value);
    }
  });

  it('with --reset brings back the default; several changes are saved all or nothing, each refusal in the api’s words', async () => {
    expect((await webSave('st-reset', { signature: 'Ann', pages: 20 })).status).toBe(200);
    const refused = await webSave('st-reset', { signature: null });
    const { errors } = refused.body as { errors: { message: string }[] };
    expect(errors).toHaveLength(1);

    // Empty text counts as a reset, and Signature has no default to go back to.
    const ran = await run('st-reset', '--reset', 'pages', '--set', 'signature=', '--as', sara);

    expect(ran).toEqual({ code: 1, out: [], err: [`error: ${errors[0]?.message ?? ''}`] });
    expect(await webValue('st-reset', 'pages')).toBe(20);
    expect(await changesOf('st-reset')).toHaveLength(1);

    expect(await run('st-reset', '--reset', 'pages', '--as', sara)).toEqual({
      code: 0,
      out: ['Saved 1 setting of st-reset: pages.'],
      err: [],
    });
    expect(
      (await run('st-reset')).out.find((line) => line.startsWith('pages'))?.split(/ {3,}/),
    ).toEqual(['pages', 'Pages', '10 (default)']);
  });

  it('refuses keys and values the settings can’t take before sending anything, one error line each', async () => {
    const before = await readAuditLog(stack.url, stack.cookie);

    expect(
      await run(
        'st-bad',
        '--set',
        'colour=red',
        '--set',
        'mode=slow',
        '--set',
        'pages=ten',
        '--set',
        'notify=maybe',
        '--set',
        'apiKey=sk-live-1234',
        '--reset',
        'size',
        '--set',
        'signature=Fine',
        '--as',
        sara,
      ),
    ).toEqual({
      code: 1,
      out: [],
      err: [
        'error: colour isn’t a setting of this plugin. Its settings: signature, pages, notify, mode, apiKey.',
        'error: Mode has no option slow. Its options: fast, careful.',
        'error: Pages takes a number, typed as digits.',
        'error: Notify is on or off: type on/off, true/false or yes/no.',
        'error: API key is a secret, so --set would leave it in your shell history: use --secret apiKey or --secret-stdin apiKey.',
        'error: size isn’t a setting of this plugin. Its settings: signature, pages, notify, mode, apiKey.',
      ],
    });
    const json = await run('st-bad', '--set', 'mode=slow', '--as', sara, '--json');
    expect(json.code).toBe(1);
    expect(JSON.parse(json.err[0] ?? '')).toEqual({
      code: 'wrong_setting',
      detail: 'Mode has no option slow. Its options: fast, careful.',
    });
    expect(await readAuditLog(stack.url, stack.cookie)).toEqual(before);
    expect((await webSettings('st-bad')).missingRequired).toEqual(['signature']);
  });

  it('refuses --set without = and a change without --as as wrong usage, exit 2', async () => {
    expect(await run('st-bad', '--set', 'signature', '--as', sara)).toEqual({
      code: 2,
      out: [],
      err: [
        'error: --set signature needs a value: --set signature=<value>.',
        'Run `paperstack plugin settings --help` to see how to use it.',
      ],
    });
    expect(await run('st-bad', '--reset', 'pages')).toEqual({
      code: 2,
      out: [],
      err: [
        'error: Say who you are with --as <email>.',
        'Run `paperstack plugin settings --help` to see how to use it.',
      ],
    });
  });

  it('refuses a change --as someone who can’t manage plugins, changing nothing', async () => {
    const before = await readAuditLog(stack.url, stack.cookie);

    expect(await run('st-who', '--set', 'signature=Max', '--as', max)).toEqual({
      code: 1,
      out: [],
      err: [`error: ${max} is a Member. Only the Owner or an Admin can manage plugins.`],
    });
    expect(await run('st-who', '--set', 'signature=Nobody', '--as', 'nobody@example.com')).toEqual({
      code: 1,
      out: [],
      err: ['error: No user with the email nobody@example.com.'],
    });
    expect(await readAuditLog(stack.url, stack.cookie)).toEqual(before);
    expect((await webSettings('st-who')).missingRequired).toEqual(['signature']);
  });

  it('refuses a plugin that isn’t installed, with how to install it', async () => {
    const refused = await callPlugin(stack.url, stack.cookie, 'GET', 'st-absent/settings');

    expect(await run('st-absent')).toEqual({
      code: 1,
      out: [],
      err: [
        `error: ${String(refused.body.detail)}`,
        'hint: install it first: paperstack plugin install st-absent --as <email>',
      ],
    });
    expect(await run('st-absent', '--set', 'pages=2', '--as', sara)).toEqual({
      code: 1,
      out: [],
      err: [
        `error: ${String(refused.body.detail)}`,
        `hint: install it first: paperstack plugin install st-absent --as ${sara}`,
      ],
    });
    // No plugin of that name at all: nothing to install.
    expect((await run('st-nowhere')).err).toHaveLength(1);
  });

  /** The `apiKey` setting of plugin `name`, as Settings → Plugins gets it. */
  const webSecret = async (name: string) =>
    ((await webSettings(name)).settings as { key: string; state?: string }[]).find(
      ({ key }) => key === 'apiKey',
    );

  /** Everything a secret could have leaked into: the api log and the audit log. */
  const logsHold = async (secret: string) =>
    [
      ...apiLog.entries.map(({ message }) => message),
      JSON.stringify(await readAuditLog(stack.url, stack.cookie)),
    ].some((text) => text.includes(secret));

  it('with --secret-stdin saves one secret read from standard input, shown nowhere, and --reset clears it', async () => {
    const secret = 'sk-stdin-5678';
    const args = ['st-stdin', '--secret-stdin', 'apiKey', '--as', sara];

    const ran = await runCommand(['plugin', 'settings', ...args], stack.commandEnv, {
      stdin: `${secret}\n`,
    });
    const json = await runCommand(['plugin', 'settings', ...args, '--json'], stack.commandEnv, {
      stdin: secret,
    });

    expect(ran).toEqual({
      code: 0,
      out: ['Saved 1 setting of st-stdin: apiKey.'],
      err: ['warning: Needs settings: signature.'],
    });
    expect(json.code).toBe(0);
    expect(json.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      await webSettings('st-stdin'),
    ]);
    expect(await webSecret('st-stdin')).toMatchObject({ state: 'set' });
    const [entry] = await changesOf('st-stdin');
    expect(entry).toMatchObject({
      fromCommandLine: true,
      details: { apiKey: { label: 'API key' } },
    });
    const seen = [...args, ...ran.out, ...ran.err, ...json.out, ...json.err].join('\n');
    expect(seen).not.toContain(secret);
    expect(await logsHold(secret)).toBe(false);

    expect(await run('st-stdin', '--reset', 'apiKey', '--as', sara)).toEqual({
      code: 0,
      out: ['Saved 1 setting of st-stdin: apiKey.'],
      err: ['warning: Needs settings: signature.'],
    });
    expect(await webSecret('st-stdin')).toMatchObject({ state: 'notSet' });
  });

  it('with --secret asks for the secret once at a hidden prompt, and refuses with no terminal to ask at', async () => {
    const secret = 'sk-prompt-9012';

    const ran = await runCommand(
      [
        'plugin',
        'settings',
        'st-prompt',
        '--secret',
        'apiKey',
        '--set',
        'signature=Hi',
        '--as',
        sara,
      ],
      stack.commandEnv,
      { attached: true, answers: [secret] },
    );

    expect(ran).toEqual({
      code: 0,
      out: ['Saved 2 settings of st-prompt: signature, apiKey.'],
      err: ['API key (hidden): '],
    });
    expect(await webSecret('st-prompt')).toMatchObject({ state: 'set' });
    expect(await logsHold(secret)).toBe(false);

    const before = await readAuditLog(stack.url, stack.cookie);
    expect(await run('st-prompt', '--secret', 'apiKey', '--as', sara)).toEqual({
      code: 2,
      out: [],
      err: [
        'error: --secret asks for the secret at a hidden prompt, and no terminal is attached to answer. Use --secret-stdin apiKey instead.',
      ],
    });
    const cancelled = await runCommand(
      ['plugin', 'settings', 'st-prompt', '--secret', 'apiKey', '--as', sara],
      stack.commandEnv,
      { attached: true, answers: [ctrlC] },
    );
    expect(cancelled).toMatchObject({
      code: 1,
      err: ['API key (hidden): ', 'Cancelled. Nothing changed.'],
    });
    expect(await readAuditLog(stack.url, stack.cookie)).toEqual(before);
  });

  it('refuses a secret flag on a setting that isn’t a secret, an empty secret, and --secret-stdin given twice', async () => {
    const before = await readAuditLog(stack.url, stack.cookie);

    expect(
      await runCommand(
        ['plugin', 'settings', 'st-bad', '--secret-stdin', 'pages', '--as', sara],
        stack.commandEnv,
        { stdin: '12' },
      ),
    ).toEqual({
      code: 1,
      out: [],
      err: ['error: Pages isn’t a secret: use --set pages=<value>.'],
    });
    expect(
      await runCommand(
        ['plugin', 'settings', 'st-bad', '--secret-stdin', 'apiKey', '--as', sara],
        stack.commandEnv,
        { stdin: '\n' },
      ),
    ).toEqual({
      code: 1,
      out: [],
      err: ['error: No secret given for API key. To clear it, use --reset apiKey.'],
    });
    expect(
      await run('st-bad', '--secret-stdin', 'apiKey', '--secret-stdin', 'other', '--as', sara),
    ).toEqual({
      code: 2,
      out: [],
      err: [
        'error: --secret-stdin reads one secret from standard input: give it once.',
        'Run `paperstack plugin settings --help` to see how to use it.',
      ],
    });
    expect(await readAuditLog(stack.url, stack.cookie)).toEqual(before);
  });

  it('takes a pick-several list as a comma list in any order, saved in option order, empty for none ticked, --reset back to the default, an option it lacks refused in the api’s words', async () => {
    expect((await run('st-choices')).out[1]?.split(/ {3,}/)).toEqual([
      'tags',
      'Tags',
      'invoice (default)',
    ]);

    expect((await run('st-choices', '--set', 'tags=letter, invoice', '--as', sara)).code).toBe(0);
    expect(await webValue('st-choices', 'tags')).toEqual(['invoice', 'letter']);
    expect((await run('st-choices')).out[1]?.split(/ {3,}/)).toEqual([
      'tags',
      'Tags',
      'invoice, letter',
    ]);

    expect((await run('st-choices', '--set', 'tags=', '--as', sara)).code).toBe(0);
    expect(await webValue('st-choices', 'tags')).toEqual([]);
    expect((await run('st-choices')).out[1]?.split(/ {3,}/)).toEqual(['tags', 'Tags', 'none']);

    expect((await run('st-choices', '--reset', 'tags', '--as', sara)).code).toBe(0);
    expect(await webValue('st-choices', 'tags')).toBeNull();
    expect((await run('st-choices')).out[1]?.split(/ {3,}/)).toEqual([
      'tags',
      'Tags',
      'invoice (default)',
    ]);
    expect((await run('st-choices', '--set', 'tags=', '--as', sara)).code).toBe(0);

    const refused = await webSave('st-choices', { tags: ['memo', 'receipt'] });
    const { errors } = refused.body as { errors: { message: string }[] };
    expect(errors).toHaveLength(1);
    expect(await run('st-choices', '--set', 'tags=memo,receipt', '--as', sara)).toEqual({
      code: 1,
      out: [],
      err: [`error: ${errors[0]?.message ?? ''}`],
    });
    expect(await webValue('st-choices', 'tags')).toEqual([]);
  });

  it('under --json prints the api’s answer as is, when showing and when changing', async () => {
    const shown = await run('st-json', '--json');
    expect(shown.code).toBe(0);
    expect(shown.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      await webSettings('st-json'),
    ]);

    const changed = await run('st-json', '--set', 'signature=Hi', '--as', sara, '--json');
    expect(changed.code).toBe(0);
    expect(changed.err).toEqual([]);
    expect(changed.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      await webSettings('st-json'),
    ]);
    expect(await webSettings('st-json')).toMatchObject({ missingRequired: [] });
  });

  it('explains itself under --help, and the overall help lists it under Plugins', async () => {
    const { code, out } = await runCommand(['plugin', 'settings', '--help'], stack.commandEnv);

    expect(code).toBe(0);
    expect(out).toEqual(
      expect.arrayContaining([
        'Usage: docker compose exec api paperstack plugin settings <name> [--set <key>=<value> …] [--reset <key> …] [--secret <key> …] [--secret-stdin <key>] [--as <email>] [--json]',
        'Same as Settings → Plugins → <plugin>.',
        expect.stringMatching(/^--as only needed to change/),
        expect.stringMatching(/^ {2}--secret-stdin <key> +Set one secret read from standard input/),
        '  docker compose exec api paperstack plugin settings ocr --set languages=eng,deu --as sara@example.com',
        expect.stringMatching(/--secret-stdin apiKey --as sara@example\.com --json/),
      ]),
    );
    const overall = await runCommand(['--help'], stack.commandEnv);
    const plugins = overall.out.slice(overall.out.indexOf('Plugins:'));
    expect(plugins.slice(0, plugins.indexOf(''))).toContainEqual(
      expect.stringMatching(/^ {2}plugin settings <name> +Show or change a plugin’s settings$/),
    );
  });
});
