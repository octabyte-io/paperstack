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

// `paperstack plugin disable` against the real api and worker, through the api's local-only door.
// Acme Docs has Ann Lee (Owner) and Sara Khan (Admin). Each test turns off a plugin of its own,
// installed and turned on through the web first; di-held is on but its folder has gone, so it is
// held off, and di-off and di-absent are not on at all.

/** Its clean-up step fails. */
const throwerCode = `export default {
  onDisable: async () => { throw new Error('The printer is on fire'); },
};`;

const warning = 'Turned off, but the plugin’s clean-up step failed: The printer is on fire';

const question = (name: string) =>
  `Turn off ${name}? Its tokens end and its waiting events are dropped. [y/N] `;

describe('paperstack plugin disable', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const sara = 'sara@example.com';

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  beforeAll(async () => {
    const on = ['di-yes', 'di-no', 'di-script', 'di-held'];
    for (const name of [...on, 'di-off', 'di-absent']) {
      await folder.add(name, { manifest: testManifest(name) });
    }
    for (const name of ['di-fail', 'di-fail-json']) {
      await folder.add(name, { manifest: testManifest(name), code: throwerCode });
    }
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    await addPerson(stack.databaseUrl, stack.owner.organizationId, 'admin', {
      name: 'Sara Khan',
      email: sara,
    });
    for (const name of [...on, 'di-fail', 'di-fail-json', 'di-off']) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
    for (const name of [...on, 'di-fail', 'di-fail-json']) {
      expect((await post(`${name}/enable`, { approvedScopes: [] })).status).toBe(200);
    }
    await folder.remove('di-held');
    stack = await stack.restart();
  });

  afterAll(async () => {
    await stack.stop();
  });

  const disable = (name: string, flags: string[], setup?: Parameters<typeof runCommand>[2]) =>
    runCommand(['plugin', 'disable', name, ...flags], stack.commandEnv, setup);

  /** The plugin as Settings → Plugins gets it. */
  const webPlugin = async (name: string) =>
    (await callPlugin(stack.url, stack.cookie, 'GET', name)).body;

  /** The `plugin.disabled` entry of plugin `name`. */
  const disabledEntryOf = async (name: string) =>
    (await readAuditLog(stack.url, stack.cookie, 'activity=plugin.disabled')).find(
      ({ subject }) => subject.id === name,
    );

  it('asks once at a terminal and turns it off, naming the --as person as doer with the mark', async () => {
    const ran = await disable('di-yes', ['--as', sara], { attached: true, answers: ['y'] });

    expect(ran).toEqual({ code: 0, out: ['Turned off di-yes.'], err: [question('di-yes')] });
    expect(await webPlugin('di-yes')).toMatchObject({
      state: 'installed',
      installed: { enabled: false },
    });
    expect(await disabledEntryOf('di-yes')).toMatchObject({
      doer: { kind: 'person', name: 'Sara Khan', email: sara },
      details: { version: '1.0.0', cleanUpFailed: false },
      ip: null,
      userAgent: null,
      fromCommandLine: true,
    });
  });

  it('cancels with nothing changed when the answer is no', async () => {
    const ran = await disable('di-no', ['--as', sara], { attached: true, answers: ['n'] });

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [question('di-no'), 'Cancelled. Nothing changed.'],
    });
    expect(await webPlugin('di-no')).toMatchObject({ state: 'enabled' });
  });

  it('with no terminal and no --yes refuses at once naming --yes; with --yes --json prints the disablePlugin body', async () => {
    const detail =
      'plugin disable asks before it turns the plugin off, and no terminal is attached to answer. Add --yes to turn it off without asking.';

    expect(await disable('di-script', ['--as', sara])).toEqual({
      code: 2,
      out: [],
      err: [`error: ${detail}`],
    });
    expect(await webPlugin('di-script')).toMatchObject({ state: 'enabled' });

    const ran = await disable('di-script', ['--as', sara, '--yes', '--json']);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      { plugin: await webPlugin('di-script'), warning: null },
    ]);
  });

  it('turns it off all the same when its clean-up step fails, warning on the error output', async () => {
    const ran = await disable('di-fail', ['--as', sara, '--yes']);

    expect(ran).toEqual({ code: 0, out: ['Turned off di-fail.'], err: [`warning: ${warning}`] });
    expect(await webPlugin('di-fail')).toMatchObject({ state: 'installed' });
    expect(await disabledEntryOf('di-fail')).toMatchObject({
      details: { cleanUpFailed: true },
      fromCommandLine: true,
    });
  });

  it('under --json prints the warning inside the disablePlugin body', async () => {
    const ran = await disable('di-fail-json', ['--as', sara, '--yes', '--json']);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      { plugin: await webPlugin('di-fail-json'), warning },
    ]);
  });

  it('says a held-off plugin’s clean-up step was not run', async () => {
    const ran = await disable('di-held', ['--as', sara], { attached: true, answers: ['yes'] });

    expect(ran).toEqual({
      code: 0,
      out: ['Turned off di-held. It was held off, so its clean-up step was not run.'],
      err: [question('di-held')],
    });
    expect(await webPlugin('di-held')).toMatchObject({
      state: 'missing',
      installed: { enabled: false },
    });
    expect(await disabledEntryOf('di-held')).toMatchObject({
      details: { heldOff: true },
      fromCommandLine: true,
    });
  });

  it('succeeds on a plugin that is off already, with the api’s sentence', async () => {
    const refused = await post('di-off/disable');

    expect(refused.body).toMatchObject({ code: 'plugin_already_disabled' });
    expect(await disable('di-off', ['--as', sara], { attached: true })).toEqual({
      code: 0,
      out: [String(refused.body.detail)],
      err: [],
    });
    // No question would be asked, so no terminal and no --yes is no refusal.
    expect(await disable('di-off', ['--as', sara])).toEqual({
      code: 0,
      out: [String(refused.body.detail)],
      err: [],
    });
    expect(await disable('di-off', ['--as', sara, '--yes', '--json'])).toEqual({
      code: 0,
      out: [JSON.stringify(await webPlugin('di-off'))],
      err: [],
    });
  });

  it('refuses a plugin that isn’t installed, with how to install it', async () => {
    const refused = await post('di-absent/disable');

    expect(await disable('di-absent', ['--as', sara, '--yes'])).toEqual({
      code: 1,
      out: [],
      err: [
        `error: ${String(refused.body.detail)}`,
        `hint: install it first: paperstack plugin install di-absent --as ${sara}`,
      ],
    });
  });

  it('explains itself under --help', async () => {
    const { code, out } = await runCommand(['plugin', 'disable', '--help'], stack.commandEnv);

    expect(code).toBe(0);
    expect(out).toEqual(
      expect.arrayContaining([
        'Usage: docker compose exec api paperstack plugin disable <name> --as <email> [--yes] [--json]',
        'Same as Turn off in Settings → Plugins.',
        'Needs --as <email>: an active Owner or Admin, named as the doer in the audit log.',
        '  docker compose exec -T api paperstack plugin disable hello --as sara@example.com --yes --json   # in a script',
      ]),
    );
  });
});
