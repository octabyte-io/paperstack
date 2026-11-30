import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDataPlugin, notesTable } from '../testing/data-plugins.js';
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

// The `paperstack plugin` commands on plugins that need other plugins (ADR 0112), against the real
// api and worker through the local-only door. In Acme Docs (Sara Khan is an Admin): AI needs OCR
// and Summaries needs AI, all on. Lonely is on, needed only by Hermit, which is off. Auto-tag is
// off, so Waiting (on, needing it) is held off and File PDFs (not installed, needing it) can't be
// turned on. Notes Store is off and keeps a note, and Notes Reader (off) needs it. Leaf needs Base,
// both on, and Book needs Shelf, neither installed: plugins that change while a question is open.

const sara = 'sara@example.com';
const needed = 'Turning OCR off also holds off AI and Summaries, which need it.';
const heldOff = 'warning: AI and Summaries are held off until OCR is on again.';
const needsAutoTag = 'warning: Needs Auto-tag >=1.0.0 (it is off).';
const goes =
  'Uninstalling it removes its settings and secrets, its scope approval, its tokens and its job runs.';
const keepQuestion = 'Keep its data, so installing again picks it up? [Y/n] ';

describe('the paperstack plugin commands on plugins that need others', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  /** The plugin as Settings → Plugins gets it. */
  const webPlugin = async (name: string) =>
    (await callPlugin(stack.url, stack.cookie, 'GET', name)).body;

  const plugin = (args: string[], setup?: Parameters<typeof runCommand>[2]) =>
    runCommand(['plugin', ...args], stack.commandEnv, setup);

  const turnOn = async (name: string) => {
    expect((await post(`${name}/enable`, { approvedScopes: [] })).status).toBe(200);
  };

  beforeAll(async () => {
    const plugins: [string, Record<string, unknown>][] = [
      ['ocr', { displayName: 'OCR', version: '1.2.0' }],
      ['smart', { displayName: 'AI', requires: { ocr: '>=1.2.0' } }],
      ['summaries', { requires: { smart: '*' } }],
      ['lonely', {}],
      ['hermit', { requires: { lonely: '*' } }],
      ['tagger', { displayName: 'Auto-tag' }],
      ['waiting', { requires: { tagger: '>=1.0.0' } }],
      ['pdfs', { displayName: 'File PDFs', requires: { tagger: '>=1.0.0' } }],
      ['notes-reader', { requires: { 'cli-nd-store': '*' } }],
      ['base', {}],
      ['leaf', { requires: { base: '*' } }],
      ['shelf', {}],
      ['book', { requires: { shelf: '*' } }],
    ];
    for (const [name, fields] of plugins) {
      await folder.add(name, { manifest: testManifest(name, fields) });
    }
    await addDataPlugin(folder, 'cli-nd-store', { '0000_notes': [notesTable] }, undefined, {
      displayName: 'Notes Store',
    });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    const organization = stack.owner.organizationId;
    await addPerson(stack.databaseUrl, organization, 'admin', { name: 'Sara Khan', email: sara });
    for (const name of [
      'ocr',
      'smart',
      'summaries',
      'lonely',
      'tagger',
      'waiting',
      'base',
      'leaf',
    ]) {
      expect((await post(`${name}/install`)).status).toBe(200);
      await turnOn(name);
    }
    for (const name of ['hermit', 'cli-nd-store', 'notes-reader']) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
    expect((await post('tagger/disable', { holdOffDependents: true })).status).toBe(200);
    await stack.sql(
      `insert into plugin_cli_nd_store.notes (organization_id, body) values ($1, 'Note')`,
      [organization],
    );
  });

  afterAll(async () => {
    await stack.stop();
  });

  describe('plugin disable on a plugin running plugins need', () => {
    it('asks with the api’s words at a terminal, and no changes nothing', async () => {
      const refused = await post('ocr/disable');
      expect(refused.body).toMatchObject({ code: 'plugin_is_needed', detail: needed });

      const ran = await plugin(['disable', 'ocr', '--as', sara], {
        attached: true,
        answers: ['n'],
      });

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [`${needed} Turn it off? [y/N] `, 'Cancelled. Nothing changed.'],
      });
      expect(await webPlugin('ocr')).toMatchObject({ state: 'enabled' });
    });

    it('with no terminal and no --yes refuses at once naming --yes, under --json with the api’s body', async () => {
      const { body } = await post('ocr/disable');

      expect(await plugin(['disable', 'ocr', '--as', sara])).toEqual({
        code: 2,
        out: [],
        err: [
          `error: ${needed} plugin disable asks before it holds them off, and no terminal is attached to answer. Add --yes to turn it off anyway.`,
        ],
      });
      const json = await plugin(['disable', 'ocr', '--as', sara, '--json']);
      expect(json).toMatchObject({ code: 2, out: [] });
      expect(json.err.map((line) => JSON.parse(line) as unknown)).toEqual([
        { code: body.code, detail: body.detail, dependents: body.dependents },
      ]);
      expect(await webPlugin('ocr')).toMatchObject({ state: 'enabled' });
    });

    it('with --yes turns it off, holding them off, and warns', async () => {
      const ran = await plugin(['disable', 'ocr', '--as', sara, '--yes']);

      expect(ran).toEqual({ code: 0, out: ['Turned off ocr.'], err: [heldOff] });
      expect(await webPlugin('smart')).toMatchObject({
        state: 'enabled',
        unmetNeeds: [{ name: 'ocr', problem: 'off' }],
      });
      await turnOn('ocr');
    });

    it('with yes typed at a terminal turns it off, holding them off', async () => {
      const ran = await plugin(['disable', 'ocr', '--as', sara], {
        attached: true,
        answers: ['y'],
      });

      expect(ran).toEqual({
        code: 0,
        out: ['Turned off ocr.'],
        err: [`${needed} Turn it off? [y/N] `, heldOff],
      });
      await turnOn('ocr');
    });

    it('with --yes --json prints the disablePlugin body only', async () => {
      const ran = await plugin(['disable', 'ocr', '--as', sara, '--yes', '--json']);

      expect(ran.code).toBe(0);
      expect(ran.err).toEqual([]);
      expect(ran.out.map((line) => JSON.parse(line) as unknown)).toEqual([
        { plugin: await webPlugin('ocr'), warning: null },
      ]);
      await turnOn('ocr');
    });

    it('asks the plain question when no running plugin needs it', async () => {
      const ran = await plugin(['disable', 'lonely', '--as', sara], {
        attached: true,
        answers: ['y'],
      });

      expect(ran).toEqual({
        code: 0,
        out: ['Turned off lonely.'],
        err: ['Turn off lonely? Its tokens end and its waiting events are dropped. [y/N] '],
      });
    });
  });

  describe('plugin disable while the plugins needing it change as it asks', () => {
    it('asks first when a running plugin needs it, and no changes nothing though none needs it by then', async () => {
      const ran = await plugin(['disable', 'base', '--as', sara], {
        attached: true,
        answers: [
          async () => {
            expect((await post('leaf/disable')).status).toBe(200);
            return 'n';
          },
        ],
      });

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [
          'Turning Base off also holds off Leaf, which needs it. Turn it off? [y/N] ',
          'Cancelled. Nothing changed.',
        ],
      });
      expect(await webPlugin('base')).toMatchObject({ state: 'enabled' });
    });

    it('says the api refused it when a plugin needing it starts running as it asks, changing nothing', async () => {
      const ran = await plugin(['disable', 'base', '--as', sara], {
        attached: true,
        answers: [
          async () => {
            await turnOn('leaf');
            return 'y';
          },
        ],
      });

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [
          'Turn off base? Its tokens end and its waiting events are dropped. [y/N] ',
          'error: Turning Base off also holds off Leaf, which needs it.',
        ],
      });
      expect(await webPlugin('base')).toMatchObject({ state: 'enabled' });
    });
  });

  describe('plugin enable on a plugin whose needs aren’t met', () => {
    it('is refused with the api’s detail, asking nothing, under --json with its body', async () => {
      expect((await post('pdfs/install')).status).toBe(200);
      const refused = await post('pdfs/enable', { approvedScopes: [] });
      expect(refused.body).toMatchObject({
        code: 'plugin_needs_plugins',
        detail: 'File PDFs can’t be turned on until it has Auto-tag >=1.0.0 (it is off).',
      });

      expect(await plugin(['enable', 'pdfs', '--as', sara], { attached: true })).toEqual({
        code: 1,
        out: [],
        err: [`error: ${String(refused.body.detail)}`],
      });
      expect(await plugin(['enable', 'pdfs', '--as', sara, '--approve=', '--json'])).toEqual({
        code: 1,
        out: [],
        err: [JSON.stringify(refused.body)],
      });
      expect(await webPlugin('pdfs')).toMatchObject({ state: 'installed' });
    });

    it('on a plugin already on that is held off for a need, succeeds with a warning', async () => {
      const ran = await plugin(['enable', 'waiting', '--as', sara, '--approve=']);

      expect(ran.code).toBe(0);
      expect(ran.err).toEqual([needsAutoTag]);
    });
  });

  it('plugin install of a plugin whose needs aren’t met succeeds with a warning', async () => {
    expect((await callPlugin(stack.url, stack.cookie, 'DELETE', 'pdfs?data=keep')).status).toBe(
      204,
    );

    const ran = await plugin(['install', 'pdfs', '--as', sara, '--yes']);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([needsAutoTag]);
  });

  describe('plugin remove of a plugin installed plugins need', () => {
    it('asks the Keep its data? question first, then is refused, under --json with the api’s body', async () => {
      const refused = await callPlugin(stack.url, stack.cookie, 'DELETE', 'cli-nd-store?data=keep');
      expect(refused.body).toMatchObject({
        code: 'plugin_has_dependents',
        detail:
          'Notes Store can’t be uninstalled while Notes-reader, which needs it, is installed. Uninstall it first.',
      });

      expect(
        await plugin(['remove', 'cli-nd-store', '--as', sara], { attached: true, answers: [''] }),
      ).toEqual({
        code: 1,
        out: [],
        err: [
          goes,
          'Its data: 1 record (under 0.1 MB).',
          keepQuestion,
          `error: ${String(refused.body.detail)}`,
        ],
      });
      const json = await plugin(['remove', 'cli-nd-store', '--as', sara, '--keep-data', '--json']);
      expect(json).toEqual({ code: 1, out: [], err: [JSON.stringify(refused.body)] });
      expect(await webPlugin('cli-nd-store')).toMatchObject({ installed: { enabled: false } });
    });

    it('refuses a plugin that is on for being on first', async () => {
      const refused = await callPlugin(stack.url, stack.cookie, 'DELETE', 'ocr?data=keep');
      expect(refused.body).toMatchObject({ code: 'plugin_enabled' });

      expect(await plugin(['remove', 'ocr', '--as', sara, '--yes'])).toEqual({
        code: 1,
        out: [],
        err: [
          `error: ${String(refused.body.detail)}`,
          `hint: turn it off first: paperstack plugin disable ocr --as ${sara}`,
        ],
      });
    });

    it('says the api refused it when a plugin needing it is installed as it asks, changing nothing', async () => {
      expect((await post('shelf/install')).status).toBe(200);

      const ran = await plugin(['remove', 'shelf', '--as', sara], {
        attached: true,
        answers: [
          async () => {
            expect((await post('book/install')).status).toBe(200);
            return 'y';
          },
        ],
      });

      expect(ran).toEqual({
        code: 1,
        out: [],
        err: [
          goes,
          'Uninstall shelf? [y/N] ',
          'error: Shelf can’t be uninstalled while Book, which needs it, is installed. Uninstall it first.',
        ],
      });
      expect(await webPlugin('shelf')).toMatchObject({ state: 'installed' });
    });

    it('uninstalls only as answered when the plugins needing it go as it asks', async () => {
      const ran = await plugin(['remove', 'cli-nd-store', '--as', sara], {
        attached: true,
        answers: [
          async () => {
            const gone = await callPlugin(
              stack.url,
              stack.cookie,
              'DELETE',
              'notes-reader?data=keep',
            );
            expect(gone.status).toBe(204);
            return '';
          },
        ],
      });

      expect(ran).toEqual({
        code: 0,
        out: ['Uninstalled cli-nd-store. Its data is kept, so installing it again picks it up.'],
        err: [goes, 'Its data: 1 record (under 0.1 MB).', keepQuestion],
      });
      expect(await webPlugin('cli-nd-store')).toMatchObject({ state: 'available' });
    });
  });

  it('plugin list shows unmet needs in the problems column', async () => {
    const { code, out } = await plugin(['list']);

    expect(code).toBe(0);
    const row = out.find((line) => line.startsWith('waiting '));
    expect(row).toMatch(/^waiting\s+1\.0\.0\s+on \(held off\)\s+Needs Auto-tag >=1\.0\.0$/);
    expect(out.find((line) => line.startsWith('smart '))).toMatch(/^smart\s+1\.0\.0\s+on$/);
  });
});
