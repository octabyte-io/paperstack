import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readEntriesWithEvents } from '../testing/audit.js';
import { addDataPlugin, notesTable, pluginDataOf } from '../testing/data-plugins.js';
import { addOtherOrganization } from '../testing/documents.js';
import {
  callPlugin,
  deletePlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
  roomyPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';

const pinsTable = `CREATE TABLE "pins" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL, "organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL, "spot" text NOT NULL);`;

// Kept data (ADR 0082): Kept-pad, Kept-grower, Kept-gone and Kept-older keep notes for Acme Docs
// (organization A), Kept-pad for Other Co (organization B) too, added straight into their tables.
// After a restart, Kept-grower's folder holds a newer version with one migration more, Kept-gone's
// folder is gone, and Kept-older's folder is older than its data.
describe('kept plugin data', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let organizationB: string;
  const names = ['kept-pad', 'kept-grower', 'kept-gone', 'kept-older'];

  beforeAll(async () => {
    await addDataPlugin(folder, 'kept-pad', { '0000_notes': [notesTable] });
    await addDataPlugin(folder, 'kept-grower', { '0000_notes': [notesTable] });
    await addDataPlugin(folder, 'kept-gone', { '0000_notes': [notesTable] });
    await addDataPlugin(folder, 'kept-older', {
      '0000_notes': [notesTable],
      '0001_pins': [pinsTable],
    });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    for (const name of names) {
      expect((await postPlugin(stack.url, stack.cookie, `${name}/install`)).status).toBe(200);
    }
    ({ organizationId: organizationB } = await addOtherOrganization(stack.databaseUrl));
    const organizationA = stack.owner.organizationId;
    for (const name of names) {
      const schema = `plugin_${name.replaceAll('-', '_')}`;
      await stack.sql(
        `insert into ${schema}.notes (organization_id, body) values ($1, 'A1'), ($1, 'A2')`,
        [organizationA],
      );
    }
    await stack.sql(`insert into plugin_kept_pad.notes (organization_id, body) values ($1, 'B1')`, [
      organizationB,
    ]);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const call = (method: string, path: string) => callPlugin(stack.url, stack.cookie, method, path);

  /** The kept data `GET /api/v1/plugins` lists. */
  async function kept() {
    const { body } = await call('GET', '');
    return body.kept as { name: string; displayName: string; data: { records: number } }[];
  }

  /** The newest entry of `activity` for plugin `name`, with its event. */
  async function newestEntry(activity: string, name: string) {
    const entries = await readEntriesWithEvents(stack.url, stack.cookie, `activity=${activity}`);
    const entry = entries.find(({ subject }) => subject.id === name);
    return { details: entry?.details, event: entry?.event };
  }

  const notesOf = (schema: string) =>
    stack.sql(
      `select organization_id::text = $1 as of_a, body from plugin_${schema}.notes order by body`,
      [stack.owner.organizationId],
    );

  it('records that a first install picked up no kept data', async () => {
    expect(await newestEntry('plugin.installed', 'kept-grower')).toMatchObject({
      details: { version: '1.0.0', keptData: false },
      event: { name: 'plugin.installed', version: 1, data: { version: '1.0.0', keptData: false } },
    });
  });

  it('lists kept data with its size once uninstalled keeping it, and counts it', async () => {
    expect(await kept()).toEqual([]);

    expect((await deletePlugin(stack.url, stack.cookie, 'kept-pad')).status).toBe(204);

    expect(await kept()).toEqual([
      {
        name: 'kept-pad',
        displayName: 'Kept-pad',
        data: {
          hasTables: true,
          records: 2,
          sizeMb: expect.any(Number) as unknown,
          tables: [
            { name: 'notes', label: 'Notes', records: 2, sizeMb: expect.any(Number) as unknown },
          ],
        },
      },
    ]);
    const { body } = await call('GET', 'kept-pad/data');
    expect(body).toMatchObject({ hasTables: true, records: 2 });
  });

  it('picks the kept data up on Install again, recording that it did', async () => {
    expect((await postPlugin(stack.url, stack.cookie, 'kept-pad/install')).status).toBe(200);

    expect(await kept()).toEqual([]);
    expect((await call('GET', 'kept-pad/data')).body).toMatchObject({ records: 2 });
    expect(await newestEntry('plugin.installed', 'kept-pad')).toMatchObject({
      details: { version: '1.0.0', keptData: true },
      event: { data: { version: '1.0.0', keptData: true } },
    });
  });

  it('refuses to delete the data of a plugin that is installed', async () => {
    const answer = await call('DELETE', 'kept-pad/data');

    expect(answer.status).toBe(409);
    expect(answer.body.code).toBe('plugin_already_installed');
    expect(await notesOf('kept_pad')).toHaveLength(3);
  });

  it('deletes kept data later, only this organization’s rows, recording plugin.data_deleted', async () => {
    expect((await deletePlugin(stack.url, stack.cookie, 'kept-pad')).status).toBe(204);

    expect((await call('DELETE', 'kept-pad/data')).status).toBe(204);

    expect(await notesOf('kept_pad')).toEqual([{ of_a: false, body: 'B1' }]);
    expect((await pluginDataOf(stack.databaseUrl, 'kept-pad')).logins).toHaveLength(2);
    expect(await kept()).toEqual([]);
    expect(await newestEntry('plugin.data_deleted', 'kept-pad')).toMatchObject({
      details: { records: 2 },
      event: { name: 'plugin.data_deleted', version: 1, data: {} },
    });
  });

  it('answers 404 for data that isn’t kept', async () => {
    expect((await call('DELETE', 'kept-pad/data')).status).toBe(404);
    expect((await call('GET', 'kept-pad/data')).status).toBe(404);
    expect((await call('DELETE', 'no-such-plugin/data')).status).toBe(404);
  });

  describe('after a restart with changed folders', () => {
    beforeAll(async () => {
      for (const name of ['kept-grower', 'kept-gone', 'kept-older']) {
        expect((await deletePlugin(stack.url, stack.cookie, name)).status).toBe(204);
      }
      await addDataPlugin(folder, 'kept-grower', {
        '0000_notes': [notesTable],
        '0001_pins': [pinsTable],
      });
      await folder.remove('kept-gone');
      await addDataPlugin(folder, 'kept-older', { '0000_notes': [notesTable] });
      stack = await stack.restart();
    });

    it('lists kept data whose folder is gone, by its last display name', async () => {
      const { body } = await call('GET', '');

      expect((body.plugins as { name: string }[]).map(({ name }) => name)).not.toContain(
        'kept-gone',
      );
      expect(
        (await kept()).map(({ name, displayName, data }) => [name, displayName, data.records]),
      ).toEqual([
        ['kept-gone', 'Kept-gone', 2],
        ['kept-grower', 'Kept-grower', 2],
        ['kept-older', 'Kept-older', 2],
      ]);
      expect((await call('GET', 'kept-gone/data')).body).toMatchObject({ records: 2 });
    });

    it('runs a newer version’s pending migrations on the kept data it picks up', async () => {
      expect((await postPlugin(stack.url, stack.cookie, 'kept-grower/install')).status).toBe(200);

      expect(await notesOf('kept_grower')).toHaveLength(2);
      expect(await stack.sql('select spot from plugin_kept_grower.pins')).toEqual([]);
      expect(
        await stack.sql('select id from plugin_kept_grower.__drizzle_migrations'),
      ).toHaveLength(2);
    });

    it('refuses Install again from a folder older than the kept data, leaving it untouched', async () => {
      const answer = await postPlugin(stack.url, stack.cookie, 'kept-older/install');

      expect(answer.status).toBe(409);
      expect(answer.body.code).toBe('plugin_data_newer');
      expect(await notesOf('kept_older')).toHaveLength(2);
      expect((await kept()).map(({ name }) => name)).toContain('kept-older');
    });

    it('deletes kept data whose folder is gone, dropping the emptied schema with its logins', async () => {
      expect((await call('DELETE', 'kept-gone/data')).status).toBe(204);

      expect(await pluginDataOf(stack.databaseUrl, 'kept-gone')).toEqual({
        schema: null,
        logins: [],
      });
      expect((await kept()).map(({ name }) => name)).toEqual(['kept-older']);
    });
  });
});
