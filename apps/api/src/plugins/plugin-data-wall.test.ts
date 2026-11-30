import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDataPlugin, notesTable, pluginLogin, runAs } from '../testing/data-plugins.js';
import {
  startPluginStack,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';

// Walled and Neighbour are installed on one PaperStack, Elsewhere on another PaperStack sharing
// its PostgreSQL server. Each of Walled's logins must stay inside Walled's own schema.
describe('the database wall around a plugin’s logins', () => {
  const folder = TestPluginsFolder.make();
  const otherFolder = TestPluginsFolder.make();
  let stack: PluginStack;
  let otherStack: PluginStack;

  beforeAll(async () => {
    await addDataPlugin(folder, 'walled', { '0000_notes': [notesTable] });
    await addDataPlugin(folder, 'neighbour', { '0000_notes': [notesTable] });
    await addDataPlugin(otherFolder, 'elsewhere', { '0000_notes': [notesTable] });
    [stack, otherStack] = await Promise.all([
      startPluginStack({ folder, timings: roomyPluginTimings() }),
      startPluginStack({ folder: otherFolder, timings: roomyPluginTimings() }),
    ]);
    for (const name of ['walled', 'neighbour']) {
      expect((await postPlugin(stack.url, stack.cookie, `${name}/install`)).status).toBe(200);
    }
    expect((await postPlugin(otherStack.url, otherStack.cookie, 'elsewhere/install')).status).toBe(
      200,
    );
  });

  afterAll(async () => {
    await Promise.all([stack.stop(), otherStack.stop()]);
  });

  describe.each(['plain', 'owner'] as const)('as the %s login', (kind) => {
    const login = () => pluginLogin(stack.databaseUrl, 'walled', kind);
    const refusal = (...statements: string[]) => runAs(login(), ...statements);

    it('reaches its own schema', async () => {
      expect(await refusal('select count(*)::int from plugin_walled.notes')).toEqual({
        rows: [{ count: 0 }],
      });
    });

    it('can’t read documents', async () => {
      expect(await refusal('select * from public.documents')).toEqual({
        refused: 'permission denied for schema public',
      });
    });

    it('can’t write tags', async () => {
      expect(
        await refusal(
          `insert into public.tags (organization_id, name) values (gen_random_uuid(), 'Mine')`,
        ),
      ).toEqual({ refused: 'permission denied for schema public' });
    });

    it('can’t read another plugin’s schema', async () => {
      expect(await refusal('select * from plugin_neighbour.notes')).toEqual({
        refused: 'permission denied for schema plugin_neighbour',
      });
    });

    it('can’t make a table in public', async () => {
      expect(await refusal('create table public.mine (id integer)')).toEqual({
        refused: 'permission denied for schema public',
      });
    });

    it('can’t run a core function', async () => {
      expect(await refusal(`select public.search_fold('Ärger')`)).toEqual({
        refused: 'permission denied for schema public',
      });
    });

    it('can’t make temporary tables', async () => {
      expect(await refusal('create temporary table scratch (id integer)')).toEqual({
        refused: expect.stringMatching(/^permission denied to create temporary tables/) as unknown,
      });
    });

    it('gains no rights by RESET ROLE, and can’t become core’s login', async () => {
      expect(await refusal('reset role', 'select * from public.documents')).toEqual({
        refused: 'permission denied for schema public',
      });
      const core = new URL(stack.databaseUrl).username;
      expect(await refusal(`set role ${core}`)).toEqual({
        refused: `permission denied to set role "${core}"`,
      });
    });

    it('can’t connect to another PaperStack’s database on the same server', async () => {
      const otherDatabase = new URL(otherStack.databaseUrl).pathname.slice(1);
      const url = new URL(login());
      url.pathname = `/${otherDatabase}`;

      expect(await runAs(url.toString(), 'select 1')).toEqual({
        refused: `permission denied for database "${otherDatabase}"`,
      });
    });
  });
});
