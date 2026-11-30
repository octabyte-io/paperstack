import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { addDataPlugin, keepNotes, notesTable } from '../testing/data-plugins.js';
import { ctrlC, runCommand } from '../testing/fake-terminal.js';
import {
  callPlugin,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
  shortPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { testManifest, TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, deactivateMembership } from '../testing/users.js';

// `paperstack plugin install` against the real api and worker, through the api's local-only door.
// Acme Docs has Ann Lee (Owner), Sara Khan (Admin), Mo (Member), Vi (Viewer) and Dee (an Admin
// whose membership is deactivated). Each test installs a plugin of its own.

/** Takes a second over its install step, saying when it starts. */
const slowCode = `export default {
  onInstall: async (ctx) => {
    ctx.log.info('Started');
    await new Promise((resolve) => setTimeout(resolve, 1000));
  },
};`;

describe('paperstack plugin install', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const sara = 'sara@example.com';

  beforeAll(async () => {
    for (const name of ['in-yes', 'in-no', 'in-script', 'in-who', 'in-json', 'in-again']) {
      await folder.add(name, { manifest: testManifest(name) });
    }
    await folder.add('in-asked', {
      manifest: testManifest('in-asked', { scopes: ['documents:read', 'tags:write'] }),
    });
    await folder.add('in-busy', { manifest: testManifest('in-busy'), code: slowCode });
    await folder.add('in-stop', { manifest: testManifest('in-stop'), code: slowCode });
    await folder.add('in-later', { manifest: testManifest('in-later', { paperstack: '>=99' }) });
    await addDataPlugin(folder, 'cli-pick', { '0000_notes': [notesTable] });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      timings: roomyPluginTimings(),
    });
    const organization = stack.owner.organizationId;
    await keepNotes(stack.databaseUrl, 'cli-pick', organization);
    await addPerson(stack.databaseUrl, organization, 'admin', { name: 'Sara Khan', email: sara });
    await addPerson(stack.databaseUrl, organization, 'member', { email: 'mo@example.com' });
    await addPerson(stack.databaseUrl, organization, 'viewer', {
      name: 'Vi Tran',
      email: 'vi@example.com',
    });
    const dee = await addPerson(stack.databaseUrl, organization, 'admin', {
      name: 'Dee Park',
      email: 'dee@example.com',
    });
    await deactivateMembership(stack.databaseUrl, dee.membershipId);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const install = (name: string, flags: string[], setup?: Parameters<typeof runCommand>[2]) =>
    runCommand(['plugin', 'install', name, ...flags], stack.commandEnv, setup);

  /** The plugin as Settings → Plugins gets it. */
  const webPlugin = async (name: string) =>
    (await callPlugin(stack.url, stack.cookie, 'GET', name)).body;

  /** The `plugin.installed` entry of plugin `name`. */
  const installedEntryOf = async (name: string) =>
    (await readAuditLog(stack.url, stack.cookie, 'activity=plugin.installed')).find(
      ({ subject }) => subject.id === name,
    );

  const stateOf = async (name: string) => (await webPlugin(name)).state;

  it('installs the plugin off, as the web would, and names the --as person as doer with the mark', async () => {
    const ran = await install('in-yes', ['--as', 'Sara@Example.com', '--yes']);

    expect(ran).toEqual({
      code: 0,
      out: [
        'Installed in-yes 1.0.0. It is off.',
        'Turn it on with: paperstack plugin enable in-yes --as Sara@Example.com',
      ],
      err: [],
    });
    expect(await webPlugin('in-yes')).toMatchObject({
      state: 'installed',
      installed: { enabled: false },
    });
    expect(await installedEntryOf('in-yes')).toMatchObject({
      activity: 'plugin.installed',
      doer: { kind: 'person', name: 'Sara Khan', email: sara },
      subject: { kind: 'plugin', id: 'in-yes' },
      ip: null,
      userAgent: null,
      fromCommandLine: true,
    });
  });

  it('asks once at a terminal, saying the scopes it will ask for when turned on', async () => {
    const ran = await install('in-asked', ['--as', sara], { attached: true, answers: ['y'] });

    expect(ran).toEqual({
      code: 0,
      out: [
        'Installed in-asked 1.0.0. It is off.',
        `Turn it on with: paperstack plugin enable in-asked --as ${sara}`,
      ],
      err: [
        'When turned on it will ask for: documents:read, tags:write.',
        'Install in-asked 1.0.0? [y/N] ',
      ],
    });
    expect(await stateOf('in-asked')).toBe('installed');
  });

  it('says kept data will be picked up, and that it was', async () => {
    const ran = await install('cli-pick', ['--as', sara], { attached: true, answers: ['yes'] });

    expect(ran).toEqual({
      code: 0,
      out: [
        'Installed cli-pick 1.0.0, with its kept data (1 record (under 0.1 MB)). It is off.',
        `Turn it on with: paperstack plugin enable cli-pick --as ${sara}`,
      ],
      err: [
        'When turned on it will ask for no scopes.',
        'Its kept data (1 record (under 0.1 MB)) will be picked up.',
        'Install cli-pick 1.0.0? [y/N] ',
      ],
    });
    expect(await installedEntryOf('cli-pick')).toMatchObject({
      details: { keptData: true },
      fromCommandLine: true,
    });
  });

  it('cancels with nothing changed when the answer is no', async () => {
    const ran = await install('in-no', ['--as', sara], { attached: true, answers: [''] });

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        'When turned on it will ask for no scopes.',
        'Install in-no 1.0.0? [y/N] ',
        'Cancelled. Nothing changed.',
      ],
    });
    expect(await stateOf('in-no')).toBe('available');
  });

  it('with no terminal and no --yes, refuses at once naming --yes', async () => {
    const detail =
      'plugin install asks before it installs, and no terminal is attached to answer. Add --yes to install without asking.';

    expect(await install('in-script', ['--as', sara])).toEqual({
      code: 2,
      out: [],
      err: [`error: ${detail}`],
    });
    expect(await install('in-script', ['--as', sara, '--json'])).toEqual({
      code: 2,
      out: [],
      err: [JSON.stringify({ code: 'needs_terminal', detail })],
    });
    expect(await stateOf('in-script')).toBe('available');
  });

  it('refuses a call without --as as wrong usage, calling nothing', async () => {
    const before = await readAuditLog(stack.url, stack.cookie);

    expect(await install('in-who', ['--yes'])).toEqual({
      code: 2,
      out: [],
      err: [
        'error: Say who you are with --as <email>.',
        'Run `paperstack plugin install --help` to see how to use it.',
      ],
    });
    expect(await install('in-who', ['--yes', '--json', '--as'])).toEqual({
      code: 2,
      out: [],
      err: [JSON.stringify({ code: 'wrong_usage', detail: 'Say who you are with --as <email>.' })],
    });
    expect(await stateOf('in-who')).toBe('available');
    expect(await readAuditLog(stack.url, stack.cookie)).toEqual(before);
  });

  it('acts only for an active Owner or Admin: an unknown, deactivated, Member or Viewer email is refused and nothing changes', async () => {
    const before = await readAuditLog(stack.url, stack.cookie);
    const refusals = {
      'nobody@example.com': 'No user with the email nobody@example.com.',
      'dee@example.com': 'dee@example.com is deactivated, so they can’t manage plugins.',
      'MO@example.com':
        'MO@example.com is a Member. Only the Owner or an Admin can manage plugins.',
      'vi@example.com':
        'vi@example.com is a Viewer. Only the Owner or an Admin can manage plugins.',
    };

    for (const [email, detail] of Object.entries(refusals)) {
      expect(await install('in-who', ['--as', email, '--yes'])).toEqual({
        code: 1,
        out: [],
        err: [`error: ${detail}`],
      });
      const ran = await install('in-who', ['--as', email, '--yes', '--json']);
      expect(ran.code).toBe(1);
      expect(ran.out).toEqual([]);
      expect(JSON.parse(ran.err[0] ?? '')).toMatchObject({ code: 'not_allowed', detail });
    }
    expect(await stateOf('in-who')).toBe('available');
    expect(await readAuditLog(stack.url, stack.cookie)).toEqual(before);
  });

  it('prints the web’s reason on one error line for a wrong name, a plugin held off, and a change in progress', async () => {
    const reasonOf = async (answer: Promise<{ body: Record<string, unknown> }>) =>
      `error: ${String((await answer).body.detail)}`;

    expect(await install('in-nope', ['--as', sara, '--yes'])).toEqual({
      code: 1,
      out: [],
      err: [await reasonOf(callPlugin(stack.url, stack.cookie, 'GET', 'in-nope'))],
    });
    expect(await install('in-later', ['--as', sara, '--yes'])).toEqual({
      code: 1,
      out: [],
      err: [await reasonOf(postPlugin(stack.url, stack.cookie, 'in-later/install'))],
    });
    const first = postPlugin(stack.url, stack.cookie, 'in-busy/install');
    await expect.poll(() => workerLog.from('plugin:in-busy')).toHaveLength(1);
    expect(await install('in-busy', ['--as', sara, '--yes'])).toEqual({
      code: 1,
      out: [],
      err: ['error: Someone else is changing this plugin, try again.'],
    });
    expect((await first).status).toBe(200);
  });

  it('succeeds on a plugin installed already, with the api’s sentence', async () => {
    expect((await install('in-again', ['--as', sara, '--yes'])).code).toBe(0);
    const refused = await postPlugin(stack.url, stack.cookie, 'in-again/install');

    expect(await install('in-again', ['--as', sara, '--yes'])).toEqual({
      code: 0,
      out: [String(refused.body.detail)],
      err: [],
    });
    // No question would be asked, so no terminal and no --yes is no refusal.
    expect(await install('in-again', ['--as', sara])).toEqual({
      code: 0,
      out: [String(refused.body.detail)],
      err: [],
    });
    expect(await install('in-again', ['--as', sara, '--yes', '--json'])).toEqual({
      code: 0,
      out: [JSON.stringify(await webPlugin('in-again'))],
      err: [],
    });
  });

  it('under --json prints the plugin as getPlugin answers it, or the api’s error body', async () => {
    const ran = await install('in-json', ['--as', sara, '--yes', '--json']);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      await webPlugin('in-json'),
    ]);
    expect(await install('in-nope', ['--as', sara, '--yes', '--json'])).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify((await callPlugin(stack.url, stack.cookie, 'GET', 'in-nope')).body)],
    });
  });

  it('on Ctrl+C stops waiting and says the change finishes or fails on the server', async () => {
    const interrupt = new AbortController();
    const running = install('in-stop', ['--as', sara, '--yes'], { interrupt: interrupt.signal });
    await expect.poll(() => workerLog.from('plugin:in-stop')).toHaveLength(1);

    interrupt.abort();

    expect(await running).toEqual({
      code: 1,
      out: [],
      err: [
        'error: stopped waiting. The change still finishes or fails on the server: check with paperstack plugin list.',
      ],
    });
    await expect.poll(() => stateOf('in-stop'), { timeout: 10_000 }).toBe('installed');
  });

  it('on Ctrl+C at its question cancels with nothing changed', async () => {
    expect(
      await install('in-script', ['--as', sara], { attached: true, answers: [ctrlC] }),
    ).toEqual({
      code: 1,
      out: [],
      err: [
        'When turned on it will ask for no scopes.',
        'Install in-script 1.0.0? [y/N] ',
        'Cancelled. Nothing changed.',
      ],
    });
    expect(await stateOf('in-script')).toBe('available');
  });

  it('explains itself under --help', async () => {
    const { code, out } = await runCommand(['plugin', 'install', '--help'], stack.commandEnv);

    expect(code).toBe(0);
    expect(out).toEqual(
      expect.arrayContaining([
        'Usage: docker compose exec api paperstack plugin install <name> --as <email> [--yes] [--json]',
        'Same as Install in Settings → Plugins.',
        '  docker compose exec -T api paperstack plugin install hello --as sara@example.com --yes --json   # in a script',
      ]),
    );
  });
});

describe('paperstack plugin install while the worker is down', () => {
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    await folder.addHello();
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      pluginTimings: shortPluginTimings(),
    });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('prints the web’s reason and how to start the worker, and saves nothing', async () => {
    const args = ['plugin', 'install', 'hello', '--as', 'ann@example.com', '--yes'];
    const refused = await postPlugin(harness.url, harness.cookie, 'hello/install');

    expect(await runCommand(args, harness.commandEnv)).toEqual({
      code: 1,
      out: [],
      err: [
        `error: ${String(refused.body.detail)}`,
        'hint: start the worker: docker compose up -d worker',
      ],
    });
    expect(await runCommand([...args, '--json'], harness.commandEnv)).toEqual({
      code: 1,
      out: [],
      err: [JSON.stringify(refused.body)],
    });
    expect(await harness.sql('select * from installed_plugins')).toEqual([]);
  });
});
