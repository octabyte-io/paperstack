import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addDataPlugin,
  brokenMigrations,
  notesTable,
  pluginDataOf,
} from '../testing/data-plugins.js';
import {
  startPluginStack,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';

describe('installing a plugin whose data can’t be set up', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  beforeAll(async () => {
    await addDataPlugin(folder, 'broken', brokenMigrations);
    await addDataPlugin(folder, 'meddler', {
      '0000_meddle': ['ALTER TABLE public.tags ADD COLUMN "meddled" text;'],
    });
    await addDataPlugin(folder, 'hasty', {
      '0000_notes': [notesTable, 'CREATE INDEX CONCURRENTLY "notes_body" ON "notes" ("body");'],
    });
    await addDataPlugin(folder, 'committer', {
      '0000_notes': [notesTable, 'COMMIT;', 'CREATE TABLE "after_commit" ("id" integer);'],
    });
    await addDataPlugin(
      folder,
      'failer',
      { '0000_notes': [notesTable] },
      `export default { onInstall: async () => { throw new Error('Out of paper'); } };`,
    );
    await addDataPlugin(folder, 'loose', {
      '0000_notes': ['CREATE TABLE "notes" ("id" uuid PRIMARY KEY, "body" text NOT NULL);'],
    });
    await addDataPlugin(folder, 'clashing', {
      '0000_notes': [notesTable, 'CREATE UNIQUE INDEX "notes_body" ON "notes" ("body");'],
    });
    await addDataPlugin(folder, 'paired', {
      '0000_pairs': [
        `CREATE TABLE "pairs" ("left" uuid, "right" uuid, "organization_id" uuid NOT NULL, CONSTRAINT "pairs_pk" PRIMARY KEY ("left", "right"));`,
      ],
    });
    await addDataPlugin(folder, 'keyed', {
      '0000_notes': [
        notesTable,
        'CREATE UNIQUE INDEX "notes_body" ON "notes" ("organization_id", "body");',
      ],
    });
    await addDataPlugin(folder, 'snapshot', {
      '0000_notes': [notesTable, 'CREATE MATERIALIZED VIEW "all_notes" AS SELECT * FROM "notes";'],
    });
    await addDataPlugin(folder, 'self-policed', {
      '0000_notes': [notesTable, 'CREATE POLICY "everyone" ON "notes" USING (true);'],
    });
    await addDataPlugin(folder, 'definer', {
      '0000_notes': [
        notesTable,
        `CREATE FUNCTION "all_notes"() RETURNS SETOF "notes" LANGUAGE sql SECURITY DEFINER AS 'SELECT * FROM "notes"';`,
      ],
    });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const install = (name: string) => postPlugin(stack.url, stack.cookie, `${name}/install`);

  async function expectNothingLeftOf(name: string) {
    expect(await pluginDataOf(stack.databaseUrl, name)).toEqual({ schema: null, logins: [] });
    expect(await stack.sql('select name from installed_plugins where name = $1', [name])).toEqual(
      [],
    );
  }

  it('refuses Broken, whose second migration fails after a good statement, and keeps nothing of it', async () => {
    expect(await install('broken')).toEqual({
      status: 422,
      body: expect.objectContaining({
        code: 'plugin_migration_failed',
        detail:
          'Broken’s data couldn’t be set up, so it wasn’t installed: its migration 0001_more_notes failed: division by zero',
      }) as unknown,
    });
    await expectNothingLeftOf('broken');
  });

  it('refuses a migration that alters a core table, leaving the table as it was', async () => {
    expect(await install('meddler')).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_migration_failed',
        detail:
          'Meddler’s data couldn’t be set up, so it wasn’t installed: its migration 0000_meddle failed: permission denied for schema public',
      },
    });
    expect(
      await stack.sql(
        `select column_name from information_schema.columns
         where table_schema = 'public' and table_name = 'tags' and column_name = 'meddled'`,
      ),
    ).toEqual([]);
    await expectNothingLeftOf('meddler');
  });

  it('refuses a statement that can’t run in a transaction', async () => {
    expect(await install('hasty')).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_migration_failed',
        detail:
          'Hasty’s data couldn’t be set up, so it wasn’t installed: its migration 0000_notes failed: CREATE INDEX CONCURRENTLY cannot run inside a transaction block',
      },
    });
    await expectNothingLeftOf('hasty');
  });

  it('refuses a migration that tries to end its transaction, keeping nothing it did', async () => {
    expect(await install('committer')).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_migration_failed',
        detail:
          'Committer’s data couldn’t be set up, so it wasn’t installed: its migration 0000_notes failed: EXECUTE of transaction commands is not implemented',
      },
    });
    await expectNothingLeftOf('committer');
  });

  it('refuses a table without organization_id, keeping nothing of it', async () => {
    expect(await install('loose')).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_migration_failed',
        detail:
          'Loose’s data couldn’t be set up, so it wasn’t installed: its table notes has no organization_id column',
      },
    });
    await expectNothingLeftOf('loose');
  });

  it('refuses a unique index that leaves out organization_id, keeping nothing of it', async () => {
    expect(await install('clashing')).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_migration_failed',
        detail:
          'Clashing’s data couldn’t be set up, so it wasn’t installed: its unique index notes_body on table notes leaves out organization_id',
      },
    });
    await expectNothingLeftOf('clashing');
  });

  it('refuses a primary key of two columns that leaves out organization_id', async () => {
    expect(await install('paired')).toMatchObject({
      status: 422,
      body: {
        detail:
          'Paired’s data couldn’t be set up, so it wasn’t installed: its unique index pairs_pk on table pairs leaves out organization_id',
      },
    });
    await expectNothingLeftOf('paired');
  });

  it('takes a single-column primary key and a unique index that includes organization_id', async () => {
    expect((await install('keyed')).status).toBe(200);
  });

  it('refuses a materialized view, which row-level security can’t guard', async () => {
    expect(await install('snapshot')).toMatchObject({
      status: 422,
      body: {
        detail:
          'Snapshot’s data couldn’t be set up, so it wasn’t installed: its materialized view all_notes can’t be guarded by row-level security; keep rows in tables',
      },
    });
    await expectNothingLeftOf('snapshot');
  });

  it('refuses a row-level security policy of the plugin’s own', async () => {
    expect(await install('self-policed')).toMatchObject({
      status: 422,
      body: {
        detail:
          'Self-policed’s data couldn’t be set up, so it wasn’t installed: its table notes has a row-level security policy of its own (everyone); PaperStack sets the only one',
      },
    });
    await expectNothingLeftOf('self-policed');
  });

  it('refuses a function that runs as its owner, getting past row-level security', async () => {
    expect(await install('definer')).toMatchObject({
      status: 422,
      body: {
        detail:
          'Definer’s data couldn’t be set up, so it wasn’t installed: its function all_notes runs as its owner (SECURITY DEFINER), getting past row-level security; drop SECURITY DEFINER',
      },
    });
    await expectNothingLeftOf('definer');
  });

  it('keeps nothing of a plugin whose install step fails after its migrations ran', async () => {
    expect(await install('failer')).toMatchObject({
      status: 422,
      body: { code: 'plugin_step_failed' },
    });
    await expectNothingLeftOf('failer');
  });
});
