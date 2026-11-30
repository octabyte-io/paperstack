import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { addDataPlugin, keepNotes, notesTable } from '../testing/data-plugins.js';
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

// `paperstack plugin remove` against the real api and worker, through the api's local-only door.
// Acme Docs has Ann Lee (Owner) and Sara Khan (Admin). The cli-rm-* plugins keep notes: those
// installed have one note of Acme Docs' written into their table; cli-rm-kept was uninstalled
// keeping its note, and cli-rm-gone too, with its folder gone since. rm-plain keeps no data,
// rm-on is on and rm-absent isn't installed.

const goes =
  'Uninstalling it removes its settings and secrets, its scope approval, its tokens and its job runs.';
const keepQuestion = 'Keep its data, so installing again picks it up? [Y/n] ';
const typeName = (name: string) =>
  `Deleting it can’t be undone. Type ${name} to delete its data for good: `;
const oneNote = '1 record (under 0.1 MB)';

describe('paperstack plugin remove', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const sara = 'sara@example.com';
  const withData = [
    'cli-rm-keep',
    'cli-rm-del',
    'cli-rm-wrong',
    'cli-rm-script',
    'cli-rm-flag',
    'cli-rm-flag-del',
  ];

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  beforeAll(async () => {
    for (const name of [...withData, 'cli-rm-kept']) {
      await addDataPlugin(folder, name, { '0000_notes': [notesTable] });
    }
    for (const name of ['rm-plain', 'rm-on', 'rm-absent']) {
      await folder.add(name, { manifest: testManifest(name) });
    }
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    const organization = stack.owner.organizationId;
    await addPerson(stack.databaseUrl, organization, 'admin', { name: 'Sara Khan', email: sara });
    for (const name of [...withData, 'rm-plain', 'rm-on']) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
    expect((await post('rm-on/enable', { approvedScopes: [] })).status).toBe(200);
    for (const name of withData) {
      await stack.sql(
        `insert into plugin_${name.replaceAll('-', '_')}.notes (organization_id, body) values ($1, 'Note')`,
        [organization],
      );
    }
    await keepNotes(stack.databaseUrl, 'cli-rm-kept', organization);
    await keepNotes(stack.databaseUrl, 'cli-rm-gone', organization);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const remove = (name: string, flags: string[], setup?: Parameters<typeof runCommand>[2]) =>
    runCommand(['plugin', 'remove', name, ...flags], stack.commandEnv, setup);

  /** The plugin as Settings → Plugins gets it. */
  const webPlugin = async (name: string) =>
    (await callPlugin(stack.url, stack.cookie, 'GET', name)).body;

  /** The records plugin `name` keeps in Acme Docs, as Settings → Plugins counts them. */
  const recordsOf = async (name: string) => {
    const { status, body } = await callPlugin(stack.url, stack.cookie, 'GET', `${name}/data`);
    return status === 404 ? null : body.records;
  };

  /** The newest `activity` entry of plugin `name`. */
  const entryOf = async (activity: string, name: string) =>
    (await readAuditLog(stack.url, stack.cookie, `activity=${activity}`)).find(
      ({ subject }) => subject.id === name,
    );

  it('keeps the data on Enter, naming the --as person with the mark, and installing again picks it up', async () => {
    const ran = await remove('cli-rm-keep', ['--as', sara], { attached: true, answers: [''] });

    expect(ran).toEqual({
      code: 0,
      out: ['Uninstalled cli-rm-keep. Its data is kept, so installing it again picks it up.'],
      err: [goes, `Its data: ${oneNote}.`, keepQuestion],
    });
    expect(await webPlugin('cli-rm-keep')).toMatchObject({ state: 'available', installed: null });
    expect(await entryOf('plugin.uninstalled', 'cli-rm-keep')).toMatchObject({
      doer: { kind: 'person', name: 'Sara Khan', email: sara },
      details: { data: 'kept' },
      ip: null,
      userAgent: null,
      fromCommandLine: true,
    });

    expect((await post('cli-rm-keep/install')).status).toBe(200);
    expect(await entryOf('plugin.installed', 'cli-rm-keep')).toMatchObject({
      details: { keptData: true },
    });
    expect(await recordsOf('cli-rm-keep')).toBe(1);
  });

  it('deletes the data for good when keeping is refused and the name is typed', async () => {
    const ran = await remove('cli-rm-del', ['--as', sara], {
      attached: true,
      answers: ['n', 'cli-rm-del'],
    });

    expect(ran).toEqual({
      code: 0,
      out: ['Uninstalled cli-rm-del and deleted its data for good.'],
      err: [goes, `Its data: ${oneNote}.`, keepQuestion, typeName('cli-rm-del')],
    });
    expect(await recordsOf('cli-rm-del')).toBeNull();
    expect(await entryOf('plugin.uninstalled', 'cli-rm-del')).toMatchObject({
      doer: { email: sara },
      details: { data: 'deleted' },
      fromCommandLine: true,
    });
  });

  it('deletes nothing when the typed name or the --delete-data name is wrong', async () => {
    const typed = await remove('cli-rm-wrong', ['--as', sara], {
      attached: true,
      answers: ['no', 'cli-rm'],
    });

    expect(typed.code).toBe(1);
    expect(typed.err.at(-1)).toBe('error: that isn’t cli-rm-wrong. Nothing was deleted.');
    expect(await remove('cli-rm-wrong', ['--as', sara, '--delete-data=hello'])).toEqual({
      code: 1,
      out: [],
      err: ['error: that isn’t cli-rm-wrong. Nothing was deleted.'],
    });
    expect(await webPlugin('cli-rm-wrong')).toMatchObject({ state: 'installed' });
    expect(await recordsOf('cli-rm-wrong')).toBe(1);
  });

  it('with no terminal, refuses a plugin with data given only --yes, naming the data flags; --keep-data --yes --json prints getPlugin', async () => {
    expect(await remove('cli-rm-script', ['--as', sara, '--yes'])).toEqual({
      code: 2,
      out: [],
      err: [
        'error: plugin remove asks what happens to the plugin’s data, and no terminal is attached to answer. Add --keep-data to keep it, or --delete-data=cli-rm-script to delete it for good.',
      ],
    });
    expect(await webPlugin('cli-rm-script')).toMatchObject({ state: 'installed' });

    const ran = await remove('cli-rm-script', ['--as', sara, '--keep-data', '--yes', '--json']);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      await webPlugin('cli-rm-script'),
    ]);
    expect(await recordsOf('cli-rm-script')).toBe(1);
  });

  it('at a terminal with --keep-data or --delete-data still says what always goes', async () => {
    expect(await remove('cli-rm-flag', ['--as', sara, '--keep-data'], { attached: true })).toEqual({
      code: 0,
      out: ['Uninstalled cli-rm-flag. Its data is kept, so installing it again picks it up.'],
      err: [goes],
    });
    expect(
      await remove('cli-rm-flag-del', ['--as', sara, '--delete-data=cli-rm-flag-del'], {
        attached: true,
      }),
    ).toEqual({
      code: 0,
      out: ['Uninstalled cli-rm-flag-del and deleted its data for good.'],
      err: [goes],
    });
  });

  it('asks no data question for a plugin without data', async () => {
    expect(await remove('rm-plain', ['--as', sara])).toEqual({
      code: 2,
      out: [],
      err: [
        'error: plugin remove asks before it uninstalls, and no terminal is attached to answer. Add --yes to uninstall without asking.',
      ],
    });

    const ran = await remove('rm-plain', ['--as', sara], { attached: true, answers: ['y'] });

    expect(ran).toEqual({
      code: 0,
      out: ['Uninstalled rm-plain.'],
      err: [goes, 'Uninstall rm-plain? [y/N] '],
    });
    expect(await webPlugin('rm-plain')).toMatchObject({ state: 'available' });
  });

  it('offers deleting kept data of a plugin that isn’t installed, with the name typed', async () => {
    const ran = await remove('cli-rm-kept', ['--as', sara], {
      attached: true,
      answers: ['cli-rm-kept'],
    });

    expect(ran).toEqual({
      code: 0,
      out: ['Deleted the kept data of cli-rm-kept for good.'],
      err: [
        `cli-rm-kept isn’t installed, but its data is kept (${oneNote}).`,
        typeName('cli-rm-kept'),
      ],
    });
    expect(await recordsOf('cli-rm-kept')).toBeNull();
    expect(await entryOf('plugin.data_deleted', 'cli-rm-kept')).toMatchObject({
      doer: { kind: 'person', name: 'Sara Khan', email: sara },
      fromCommandLine: true,
    });
  });

  it('says when a kept plugin’s folder is gone, needs --delete-data with no terminal, and prints null under --json', async () => {
    expect(await remove('cli-rm-gone', ['--as', sara, '--yes'])).toEqual({
      code: 2,
      out: [],
      err: [
        'error: plugin remove asks for the plugin’s name before it deletes its kept data, and no terminal is attached to answer. Add --delete-data=cli-rm-gone to delete it for good.',
      ],
    });
    const asked = await remove('cli-rm-gone', ['--as', sara], { attached: true, answers: ['x'] });
    expect(asked.err).toEqual([
      `cli-rm-gone isn’t installed and its folder is gone, but its data is kept (${oneNote}).`,
      typeName('cli-rm-gone'),
      'error: that isn’t cli-rm-gone. Nothing was deleted.',
    ]);

    expect(
      await remove('cli-rm-gone', ['--as', sara, '--delete-data=cli-rm-gone', '--json']),
    ).toEqual({ code: 0, out: ['null'], err: [] });
    expect(await recordsOf('cli-rm-gone')).toBeNull();
  });

  it('refuses a plugin that is on, with how to turn it off', async () => {
    expect(await remove('rm-on', ['--as', sara, '--yes'])).toEqual({
      code: 1,
      out: [],
      err: [
        'error: Rm-on is on. Turn it off before uninstalling it.',
        `hint: turn it off first: paperstack plugin disable rm-on --as ${sara}`,
      ],
    });
    expect(await webPlugin('rm-on')).toMatchObject({ state: 'enabled' });
  });

  it('succeeds on a plugin that isn’t installed and keeps no data, with the api’s sentence', async () => {
    expect(await remove('rm-absent', ['--as', sara], { attached: true })).toEqual({
      code: 0,
      out: ['Rm-absent isn’t installed.'],
      err: [],
    });
    expect(await remove('rm-absent', ['--as', sara, '--json'])).toEqual({
      code: 0,
      out: [JSON.stringify(await webPlugin('rm-absent'))],
      err: [],
    });
  });

  it('explains itself under --help', async () => {
    const { code, out } = await runCommand(['plugin', 'remove', '--help'], stack.commandEnv);

    expect(code).toBe(0);
    expect(out).toEqual(
      expect.arrayContaining([
        'Usage: docker compose exec api paperstack plugin remove <name> --as <email> [--keep-data | --delete-data=<name>] [--yes] [--json]',
        'Same as Uninstall in Settings → Plugins.',
        'Needs --as <email>: an active Owner or Admin, named as the doer in the audit log.',
        '  docker compose exec -T api paperstack plugin remove hello --as sara@example.com --keep-data --yes --json   # in a script',
      ]),
    );
  });
});
