import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addDataPlugin,
  brokenMigrations,
  notesTable,
  type TestMigrations,
} from '../testing/data-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  postPlugin,
  type PluginStack,
  roomyPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { paperstackVersion } from '../version.js';

// A failed update at api start: "Broken" (the test-only fixture, here as plugin `fragile`) gets a
// version whose second migration fails after a statement that would have succeeded, while
// `steady`, upgraded at the same start, has one that works.

/** Broken's fixed second migration. */
const fixedMigrations: TestMigrations = {
  '0000_notes': [notesTable],
  '0001_more_notes': [
    'CREATE TABLE "more_notes" ("id" uuid PRIMARY KEY, "organization_id" uuid NOT NULL);',
  ],
};

const steadyMigrations: TestMigrations = {
  '0000_notes': [notesTable],
  '0001_note_tags': ['ALTER TABLE "notes" ADD COLUMN "tag" text;'],
};

const broken = { displayName: 'Broken' };

describe('a plugin whose update fails at api start', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const apiLogger = new RecordingLogger();
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addDataPlugin(folder, 'fragile', { '0000_notes': [notesTable] }, undefined, broken);
    await addDataPlugin(folder, 'steady', { '0000_notes': [notesTable] });
    stack = await startPluginStack({ folder, apiLogger, timings: roomyPluginTimings() });
    for (const name of ['fragile', 'steady']) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
    await stack.sql(
      `insert into plugin_fragile.notes (organization_id, body) values ($1, 'Kept')`,
      [stack.owner.organizationId],
    );
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);
  const plugin = async (name: string) =>
    (await (
      await fetch(`${stack.url}/api/v1/plugins/${name}`, { headers: { cookie: stack.cookie } })
    ).json()) as Record<string, unknown>;
  const journalOf = (schema: string) =>
    stack.sql(`select * from ${schema}.__drizzle_migrations order by id`);
  const fragileData = async () => ({
    notes: await stack.sql('select * from plugin_fragile.notes order by id'),
    journal: await journalOf('plugin_fragile'),
    tables: await stack.sql(
      `select table_name from information_schema.tables where table_schema = 'plugin_fragile'
       order by table_name`,
    ),
  });

  it('holds only that plugin off as “Update failed” with the error, its data as it was', async () => {
    const before = await fragileData();
    await addDataPlugin(folder, 'fragile', brokenMigrations, undefined, {
      ...broken,
      version: '1.1.0',
    });
    await addDataPlugin(folder, 'steady', steadyMigrations, undefined, { version: '1.1.0' });
    await stack.sql('delete from paperstack_versions');

    const logged = apiLogger.entries.length;
    stack = await stack.restart();

    // Its own line says why; the line naming every plugin held off comes only at the end of a
    // real upgrade of the database, and this start upgraded only plugins.
    const lines = apiLogger.entries.slice(logged);
    expect(lines).toContainEqual({
      level: 'error',
      message: expect.stringMatching(
        /^The plugin fragile is held off: the update of its data failed: /,
      ) as unknown,
    });
    expect(lines.filter(({ message }) => message.includes('See Settings'))).toEqual([]);
    expect(await plugin('fragile')).toMatchObject({
      displayName: 'Broken',
      version: '1.0.0',
      state: 'update_failed',
      installed: { version: '1.0.0' },
      problems: [
        'The update of its data failed, so its data is as it was: migration 0001_more_notes failed: division by zero. Put in a fixed folder and restart PaperStack',
      ],
    });
    expect(await fragileData()).toEqual(before);
    expect(await post('fragile/enable', { approvedScopes: [] })).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_held_off',
        detail: 'The update of Broken’s data failed, so it can’t be turned on.',
      },
    });
    // Core and the other plugins work on.
    expect(await plugin('steady')).toMatchObject({ state: 'installed', version: '1.1.0' });
    expect(await journalOf('plugin_steady')).toHaveLength(2);
    await steps.upload('still-works.txt');
    // A start with a plugin held off is still a good start of this PaperStack version.
    expect(await stack.sql('select version from paperstack_versions')).toEqual([
      { version: paperstackVersion },
    ]);
  });

  it('runs the fixed folder’s migration at the next start', async () => {
    await addDataPlugin(folder, 'fragile', fixedMigrations, undefined, {
      ...broken,
      version: '1.1.1',
    });

    stack = await stack.restart();

    expect(await plugin('fragile')).toMatchObject({
      state: 'installed',
      version: '1.1.1',
      installed: { version: '1.1.1' },
      problems: [],
    });
    const data = await fragileData();
    expect(data.journal).toHaveLength(2);
    expect(data.tables).toEqual([
      { table_name: '__drizzle_migrations' },
      { table_name: 'more_notes' },
      { table_name: 'notes' },
    ]);
    expect(data.notes).toMatchObject([{ body: 'Kept' }]);
    expect((await post('fragile/enable', { approvedScopes: [] })).status).toBe(200);
  });
});
