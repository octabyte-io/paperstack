import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QUEUE_PREFIX } from '../queue/queue.module.js';
import { startApi } from '../start-api.js';
import { readEntriesWithEvents } from '../testing/audit.js';
import { addDataPlugin, notesTable, pluginDataOf } from '../testing/data-plugins.js';
import { addOtherOrganization } from '../testing/documents.js';
import {
  deletePlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
  roomyPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { INSTALL_KIND } from './plugin-data.js';

const pinsTable = `CREATE TABLE "pins" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL, "organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL, "spot" text NOT NULL);`;

/** The core tables uninstalling changes by itself: the installed row, its entry and event. */
const changedByUninstall = ['installed_plugins', 'audit_entries', 'events', 'event_done_marks'];

// Keepsake, Shredder, Shared-pad and Cloud-pad keep notes (Shredder pins too) for Acme Docs
// (organization A) and, for the shared ones, Other Co (organization B), whose rows are added
// straight into their tables; Blank-pad has tables but no rows; Empty-hand ships no migrations, so it keeps no data at all.
describe('what uninstalling a plugin does with its data', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let organizationB: string;

  beforeAll(async () => {
    await addDataPlugin(folder, 'keepsake', { '0000_notes': [notesTable] });
    await addDataPlugin(folder, 'shredder', {
      '0000_notes': [notesTable],
      '0001_pins': [pinsTable],
    });
    await addDataPlugin(folder, 'shared-pad', { '0000_notes': [notesTable] });
    await addDataPlugin(folder, 'cloud-pad', { '0000_notes': [notesTable] });
    await addDataPlugin(folder, 'blank-pad', { '0000_notes': [notesTable] });
    await folder.add('empty-hand', { manifest: testManifest('empty-hand') });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    for (const name of [
      'keepsake',
      'shredder',
      'shared-pad',
      'cloud-pad',
      'blank-pad',
      'empty-hand',
    ]) {
      expect((await postPlugin(stack.url, stack.cookie, `${name}/install`)).status).toBe(200);
    }
    ({ organizationId: organizationB } = await addOtherOrganization(stack.databaseUrl));
    for (const name of ['shared-pad', 'cloud-pad']) {
      await stack.sql(
        `insert into installed_plugins (organization_id, name, version, installed_by)
         values ($1, $2, '1.0.0', $3)`,
        [organizationB, name, stack.owner.userId],
      );
    }
    const organizationA = stack.owner.organizationId;
    for (const schema of ['keepsake', 'shredder', 'shared_pad', 'cloud_pad']) {
      await stack.sql(
        `insert into plugin_${schema}.notes (organization_id, body)
         values ($1, 'A1'), ($1, 'A2')${schema.endsWith('pad') ? `, ($2, 'B1')` : ''}`,
        schema.endsWith('pad') ? [organizationA, organizationB] : [organizationA],
      );
    }
    await stack.sql(`insert into plugin_shredder.pins (organization_id, spot) values ($1, 'top')`, [
      organizationA,
    ]);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const uninstall = (name: string, data?: 'keep' | 'delete', url = stack.url) =>
    deletePlugin(url, stack.cookie, name, data);

  /** The rows in each core table (but those uninstalling changes by itself), by name. */
  async function coreCounts(): Promise<Record<string, number>> {
    const tables = await stack.sql(
      `select tablename from pg_tables where schemaname = 'public' and tablename <> all($1)
       order by tablename`,
      [changedByUninstall],
    );
    const counts: Record<string, number> = {};
    for (const { tablename } of tables) {
      const [row] = await stack.sql(`select count(*)::int as count from "${String(tablename)}"`);
      counts[String(tablename)] = Number(row?.count);
    }
    return counts;
  }

  /** The `data` of the newest `plugin.uninstalled` entry and its event, for plugin `name`. */
  async function uninstalledData(name: string) {
    const entries = await readEntriesWithEvents(
      stack.url,
      stack.cookie,
      'activity=plugin.uninstalled',
    );
    const entry = entries.find(({ subject }) => subject.id === name);
    return { details: entry?.details, event: entry?.event };
  }

  const notesOf = async (schema: string) =>
    stack.sql(
      `select organization_id::text = $1 as of_a, body from plugin_${schema}.notes order by body`,
      [stack.owner.organizationId],
    );

  it('keeps the data untouched by default and records data: kept', async () => {
    const before = await coreCounts();

    expect((await uninstall('keepsake')).status).toBe(204);

    expect(await notesOf('keepsake')).toEqual([
      { of_a: true, body: 'A1' },
      { of_a: true, body: 'A2' },
    ]);
    expect(await pluginDataOf(stack.databaseUrl, 'keepsake')).toEqual({
      schema: 'plugin_keepsake owned by plugin_keepsake_owner',
      logins: ['plugin_keepsake', 'plugin_keepsake_owner'],
    });
    expect(await coreCounts()).toEqual(before);
    expect(await uninstalledData('keepsake')).toMatchObject({
      details: { version: '1.0.0', data: 'kept' },
      event: { name: 'plugin.uninstalled', version: 1, data: { data: 'kept' } },
    });
  });

  it('deletes only this organization’s rows: B’s rows and the schema stay while B has rows', async () => {
    const before = await coreCounts();

    expect((await uninstall('shared-pad', 'delete')).status).toBe(204);

    expect(await notesOf('shared_pad')).toEqual([{ of_a: false, body: 'B1' }]);
    expect((await pluginDataOf(stack.databaseUrl, 'shared-pad')).logins).toHaveLength(2);
    expect(await coreCounts()).toEqual(before);
    expect(await uninstalledData('shared-pad')).toMatchObject({
      details: { version: '1.0.0', data: 'deleted' },
      event: { data: { data: 'deleted' } },
    });
  });

  it('drops an emptied schema with its logins and journal on a self-hosted install', async () => {
    const before = await coreCounts();

    expect((await uninstall('shredder', 'delete')).status).toBe(204);

    expect(await pluginDataOf(stack.databaseUrl, 'shredder')).toEqual({
      schema: null,
      logins: [],
    });
    expect(await coreCounts()).toEqual(before);
    expect((await uninstalledData('shredder')).details).toMatchObject({ data: 'deleted' });
  });

  it('never drops a schema on PaperStack Cloud, emptied or not', async () => {
    await stack.sql(`delete from plugin_cloud_pad.notes where organization_id = $1`, [
      organizationB,
    ]);
    await stack.sql(
      `delete from installed_plugins where name = 'cloud-pad' and organization_id = $1`,
      [organizationB],
    );
    const cloud: INestApplication = await startApi(
      testApiEnv(stack.databaseUrl, {
        PLUGINS_PATH: folder.path,
        STORAGE_LOCAL_PATH: stack.storageFolder,
      }),
      {
        createApp: swapProviders(
          { provide: QUEUE_PREFIX, useValue: stack.queuePrefix },
          { provide: INSTALL_KIND, useValue: 'cloud' },
        ),
      },
    );
    try {
      expect((await uninstall('cloud-pad', 'delete', await cloud.getUrl())).status).toBe(204);
    } finally {
      await cloud.close();
    }

    expect(await notesOf('cloud_pad')).toEqual([]);
    expect((await pluginDataOf(stack.databaseUrl, 'cloud-pad')).schema).not.toBeNull();
  });

  it('keeps nothing of a plugin whose tables hold no rows: drops its schema and records data: none', async () => {
    const before = await coreCounts();

    expect((await uninstall('blank-pad', 'keep')).status).toBe(204);

    expect(await pluginDataOf(stack.databaseUrl, 'blank-pad')).toEqual({
      schema: null,
      logins: [],
    });
    expect(await coreCounts()).toEqual(before);
    expect(await uninstalledData('blank-pad')).toMatchObject({
      details: { version: '1.0.0', data: 'none' },
      event: { data: { data: 'none' } },
    });
  });

  it('records data: none for a plugin that keeps no data, whatever was asked', async () => {
    expect((await uninstall('empty-hand', 'delete')).status).toBe(204);

    expect(await uninstalledData('empty-hand')).toMatchObject({
      details: { version: '1.0.0', data: 'none' },
      event: { data: { data: 'none' } },
    });
  });

  it('refuses a data choice that is neither keep nor delete', async () => {
    expect((await postPlugin(stack.url, stack.cookie, 'keepsake/install')).status).toBe(200);

    const answer = await deletePlugin(stack.url, stack.cookie, 'keepsake?data=shred');

    expect(answer.status).toBe(400);
  });
});
