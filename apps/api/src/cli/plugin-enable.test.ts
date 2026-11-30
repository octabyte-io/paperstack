import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { runCommand } from '../testing/fake-terminal.js';
import {
  callPlugin,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { testManifest, TestPluginsFolder } from '../testing/plugins-folder.js';
import { addPerson } from '../testing/users.js';

// `paperstack plugin enable` against the real api and worker, through the api's local-only door.
// Acme Docs has Ann Lee (Owner) and Sara Khan (Admin). Each test turns on a plugin of its own,
// installed through the web first; en-update is on and its newer version asks for one more scope.

/** Asks for one scope that only sees and one strong one, and hears one event. */
const asking = { scopes: ['documents:read', 'tags:write'], events: ['document.created'] };

describe('paperstack plugin enable', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const sara = 'sara@example.com';

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  beforeAll(async () => {
    const installed = ['en-yes', 'en-no', 'en-script', 'en-wrong', 'en-flag', 'en-json'];
    for (const name of installed) {
      await folder.add(name, { manifest: testManifest(name, asking) });
    }
    await folder.add('en-none', { manifest: testManifest('en-none') });
    await folder.add('en-again', { manifest: testManifest('en-again') });
    await folder.add('en-absent', { manifest: testManifest('en-absent') });
    await folder.add('en-settings', {
      manifest: testManifest('en-settings', {
        settings: [{ key: 'signature', type: 'text', label: 'Signature', required: true }],
      }),
    });
    await folder.add('en-update', {
      manifest: testManifest('en-update', { scopes: ['documents:read'] }),
    });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    await addPerson(stack.databaseUrl, stack.owner.organizationId, 'admin', {
      name: 'Sara Khan',
      email: sara,
    });
    for (const name of [...installed, 'en-none', 'en-again', 'en-settings', 'en-update']) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
    expect((await post('en-again/enable', { approvedScopes: [] })).status).toBe(200);
    expect((await post('en-update/enable', { approvedScopes: ['documents:read'] })).status).toBe(
      200,
    );
    await folder.add('en-update', {
      manifest: testManifest('en-update', { version: '1.1.0', scopes: asking.scopes }),
    });
    stack = await stack.restart();
  });

  afterAll(async () => {
    await stack.stop();
  });

  const enable = (name: string, flags: string[], setup?: Parameters<typeof runCommand>[2]) =>
    runCommand(['plugin', 'enable', name, ...flags], stack.commandEnv, setup);

  /** The plugin as Settings → Plugins gets it. */
  const webPlugin = async (name: string) =>
    (await callPlugin(stack.url, stack.cookie, 'GET', name)).body;

  /** The `activity` entry of plugin `name`. */
  const entryOf = async (activity: string, name: string) =>
    (await readAuditLog(stack.url, stack.cookie, `activity=${activity}`)).find(
      ({ subject }) => subject.id === name,
    );

  it('at a terminal lists the scopes (strong ones marked) and events, and turns it on approving them', async () => {
    const ran = await enable('en-yes', ['--as', sara], { attached: true, answers: ['y'] });

    expect(ran).toEqual({
      code: 0,
      out: ['Turned on en-yes.'],
      err: [
        'en-yes 1.0.0 asks for these scopes:',
        '  documents:read   See and download documents',
        '  tags:write       Make and change tags         strong',
        'It will hear these events: document.created.',
        'Approve all 2 scopes and turn it on? [y/N] ',
      ],
    });
    expect(await webPlugin('en-yes')).toMatchObject({
      state: 'enabled',
      installed: { enabled: true, approvedScopes: asking.scopes },
    });
    expect(await entryOf('plugin.enabled', 'en-yes')).toMatchObject({
      doer: { kind: 'person', name: 'Sara Khan', email: sara },
      details: { approvedScopes: asking.scopes },
      ip: null,
      userAgent: null,
      fromCommandLine: true,
    });
  });

  it('on a plugin that is on and Needs approval, asks only about the new scopes and approves them', async () => {
    const ran = await enable('en-update', ['--as', sara], { attached: true, answers: ['yes'] });

    expect(ran).toEqual({
      code: 0,
      out: ['Approved the new scopes of en-update: tags:write.'],
      err: [
        'en-update is on, and version 1.1.0 asks for 1 scope more:',
        '  tags:write   Make and change tags   strong',
        'It keeps running on its old approval until then.',
        'Approve it? [y/N] ',
      ],
    });
    expect(await webPlugin('en-update')).toMatchObject({
      state: 'enabled',
      installed: { enabled: true, approvedScopes: asking.scopes },
    });
    expect(await entryOf('plugin.scopes_approved', 'en-update')).toMatchObject({
      doer: { kind: 'person', name: 'Sara Khan', email: sara },
      details: { scopesAdded: ['tags:write'] },
      fromCommandLine: true,
    });
  });

  it('cancels with nothing changed when the answer is no', async () => {
    const ran = await enable('en-no', ['--as', sara], { attached: true, answers: ['n'] });

    expect(ran.code).toBe(1);
    expect(ran.out).toEqual([]);
    expect(ran.err.slice(-2)).toEqual([
      'Approve all 2 scopes and turn it on? [y/N] ',
      'Cancelled. Nothing changed.',
    ]);
    expect(await webPlugin('en-no')).toMatchObject({ state: 'installed' });
  });

  it('asks only to turn on a plugin asking for no scopes', async () => {
    const ran = await enable('en-none', ['--as', sara], { attached: true, answers: ['y'] });

    expect(ran).toEqual({
      code: 0,
      out: ['Turned on en-none.'],
      err: ['en-none 1.0.0 asks for no scopes.', 'It will hear no events.', 'Turn it on? [y/N] '],
    });
  });

  it('with --approve naming exactly the scopes asked for, turns it on with no terminal', async () => {
    const ran = await enable('en-script', [
      '--as',
      sara,
      '--approve=tags:write,documents:read',
      '--json',
    ]);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      await webPlugin('en-script'),
    ]);
    expect(await webPlugin('en-script')).toMatchObject({
      state: 'enabled',
      installed: { approvedScopes: asking.scopes },
    });
  });

  it('refuses --approve naming other scopes than asked for, with its hint, changing nothing', async () => {
    const before = await readAuditLog(stack.url, stack.cookie);
    const leftOut = await post('en-wrong/enable', { approvedScopes: ['documents:read'] });

    expect(await enable('en-wrong', ['--as', sara, '--approve=documents:read'])).toEqual({
      code: 1,
      out: [],
      err: [
        `error: ${String(leftOut.body.detail)}`,
        'hint: run it again with --approve=documents:read,tags:write',
      ],
    });
    const json = await enable('en-wrong', ['--as', sara, '--approve=', '--json']);
    expect(json.code).toBe(1);
    expect(json.out).toEqual([]);
    expect(JSON.parse(json.err[0] ?? '')).toMatchObject({ code: 'plugin_scopes_not_approved' });
    expect(await webPlugin('en-wrong')).toMatchObject({ state: 'installed' });
    expect(await readAuditLog(stack.url, stack.cookie)).toEqual(before);
  });

  it('with no terminal and no --approve refuses at once naming --approve, --yes or not', async () => {
    const detail =
      'plugin enable asks you to approve the scopes the plugin asks for, and no terminal is attached to answer. Add --approve=<scopes> naming the scopes you approve.';

    expect(await enable('en-flag', ['--as', sara, '--yes'])).toEqual({
      code: 2,
      out: [],
      err: [`error: ${detail}`],
    });
    expect(await enable('en-flag', ['--as', sara, '--yes', '--json'])).toEqual({
      code: 2,
      out: [],
      err: [JSON.stringify({ code: 'needs_terminal', detail })],
    });
    expect(await webPlugin('en-flag')).toMatchObject({ state: 'installed' });
  });

  it('refuses a plugin that needs settings as the web does, with the command to fill them in', async () => {
    const refused = await post('en-settings/enable', { approvedScopes: [] });

    expect(refused.body).toMatchObject({ detail: 'Fill in Signature first.' });
    expect(await enable('en-settings', ['--as', sara], { attached: true, answers: [] })).toEqual({
      code: 1,
      out: [],
      err: [
        'error: Fill in Signature first.',
        `hint: fill them in: paperstack plugin settings en-settings --set signature=… --as ${sara}`,
      ],
    });
    expect(await enable('en-settings', ['--as', sara])).toEqual({
      code: 1,
      out: [],
      err: [
        'error: Fill in Signature first.',
        `hint: fill them in: paperstack plugin settings en-settings --set signature=… --as ${sara}`,
      ],
    });
    expect(await enable('en-settings', ['--as', sara, '--approve=', '--json'])).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify(refused.body)],
    });
  });

  it('refuses a plugin that isn’t installed, with how to install it', async () => {
    const refused = await post('en-absent/enable', { approvedScopes: [] });

    expect(await enable('en-absent', ['--as', sara, '--approve='])).toEqual({
      code: 1,
      out: [],
      err: [
        `error: ${String(refused.body.detail)}`,
        `hint: install it first: paperstack plugin install en-absent --as ${sara}`,
      ],
    });
  });

  it('succeeds on a plugin that is on already, with the api’s sentence', async () => {
    const refused = await post('en-again/enable', { approvedScopes: [] });

    expect(refused.body).toMatchObject({ code: 'plugin_already_enabled' });
    expect(await enable('en-again', ['--as', sara], { attached: true })).toEqual({
      code: 0,
      out: [String(refused.body.detail)],
      err: [],
    });
    // No question would be asked, so no terminal and no --approve is no refusal.
    expect(await enable('en-again', ['--as', sara])).toEqual({
      code: 0,
      out: [String(refused.body.detail)],
      err: [],
    });
    expect(await enable('en-again', ['--as', sara, '--approve=', '--json'])).toEqual({
      code: 0,
      out: [JSON.stringify(await webPlugin('en-again'))],
      err: [],
    });
  });

  it('under --json at a terminal still asks, then prints the plugin as getPlugin answers it', async () => {
    const ran = await enable('en-json', ['--as', sara, '--json'], {
      attached: true,
      answers: ['y'],
    });

    expect(ran.code).toBe(0);
    expect(ran.err.at(-1)).toBe('Approve all 2 scopes and turn it on? [y/N] ');
    expect(ran.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      await webPlugin('en-json'),
    ]);
  });

  it('explains itself under --help', async () => {
    const { code, out } = await runCommand(['plugin', 'enable', '--help'], stack.commandEnv);

    expect(code).toBe(0);
    expect(out).toEqual(
      expect.arrayContaining([
        'Usage: docker compose exec api paperstack plugin enable <name> --as <email> [--approve=<scopes>] [--json]',
        'Same as Turn on in Settings → Plugins.',
        'Needs --as <email>: an active Owner or Admin, named as the doer in the audit log.',
        '  docker compose exec -T api paperstack plugin enable hello --as sara@example.com --approve=documents:read --json   # in a script',
      ]),
    );
  });
});
