import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { afterAll, describe, expect, it } from 'vitest';

import { organizationId } from '../data/index.js';
import { definePlugin, type HandlerContext } from '../index.js';
import { createTestEnvironment } from './index.js';

// A plugin that keeps plugin data gets its real migrations run on PGlite with the production rules
// (ADR 0099). PGlite starts slowly, the first time in each test file most of all.
const slow = { timeout: 120_000 };

/** The plugin's one table, as its author declares it. */
const notes = pgTable('notes', {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: organizationId(),
  documentId: uuid('document_id').notNull(),
  text: text().notNull(),
});

const notesMigration = `CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"text" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "notes_document_idx" ON "notes" USING btree ("organization_id","document_id");`;

const manifest = {
  name: 'note-taker',
  version: '1.0.0',
  displayName: 'Note taker',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: ['document.created'],
};

const folders: string[] = [];

afterAll(async () => {
  await Promise.all(folders.map((folder) => rm(folder, { recursive: true })));
});

/** A plugin folder whose `migrations/` holds `migrations` (tag to SQL), as drizzle-kit makes it. */
async function pluginFolder(migrations: Record<string, string>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'plugin-data-test-'));
  folders.push(folder);
  await mkdir(join(folder, 'migrations/meta'), { recursive: true });
  const entries = Object.keys(migrations).map((tag, idx) => ({
    idx,
    version: '7',
    when: 1_760_000_000_000 + idx * 1000,
    tag,
    breakpoints: true,
  }));
  await writeFile(
    join(folder, 'migrations/meta/_journal.json'),
    JSON.stringify({ version: '7', dialect: 'postgresql', entries }),
  );
  for (const [tag, text] of Object.entries(migrations)) {
    await writeFile(join(folder, `migrations/${tag}.sql`), text);
  }
  return folder;
}

const notesFolder = await pluginFolder({ '0000_notes': notesMigration });

/** A plugin that notes each uploaded document's name in its own table. */
const noteTaker = definePlugin({
  events: {
    'document.created': async (event, ctx) => {
      const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
      await ctx.db
        .insert(notes)
        .values({ documentId: document.id, text: `Got ${document.fileName}` });
    },
  },
});

/** A plugin that runs `work` on each upload and keeps what it threw. */
function failingPlugin(work: (ctx: HandlerContext) => Promise<unknown>) {
  const errors: unknown[] = [];
  const plugin = definePlugin({
    events: {
      'document.created': async (_, ctx) => {
        await work(ctx).catch((error: unknown) => errors.push(error));
      },
    },
  });
  return { plugin, errors };
}

const upload = (
  ps: {
    person: {
      documents: { upload: (options: { body: { file: File } }) => Promise<{ id: string }> };
    };
  },
  name = 'Invoice.pdf',
) =>
  ps.person.documents.upload({
    body: { file: new File(['%PDF-1.7'], name, { type: 'application/pdf' }) },
  });

/** The PostgreSQL error a Drizzle query failed with. */
const causeOf = (error: unknown) => (error as { cause?: Error }).cause ?? error;

describe('a plugin that keeps plugin data', () => {
  it('writes a row from its handler that ps.db reads back', slow, async () => {
    await using ps = await createTestEnvironment({
      plugin: noteTaker,
      manifest,
      folder: notesFolder,
    });

    const { id } = await upload(ps);
    await ps.settle();

    const rows = await ps.db.select({ documentId: notes.documentId, text: notes.text }).from(notes);
    expect(rows).toEqual([{ documentId: id, text: 'Got Invoice.pdf' }]);
  });

  it('keeps each organization to its own rows', slow, async () => {
    await using ps = await createTestEnvironment({
      plugin: noteTaker,
      manifest,
      folder: notesFolder,
    });
    const other = ps.dbIn(crypto.randomUUID());
    await other.insert(notes).values({ documentId: crypto.randomUUID(), text: 'Not yours' });

    await upload(ps);
    await ps.settle();

    expect((await ps.db.select({ text: notes.text }).from(notes)).map((row) => row.text)).toEqual([
      'Got Invoice.pdf',
    ]);
    expect((await other.select({ text: notes.text }).from(notes)).map((row) => row.text)).toEqual([
      'Not yours',
    ]);
  });

  it('gives each environment a fresh database of its own', slow, async () => {
    await using first = await createTestEnvironment({
      plugin: noteTaker,
      manifest,
      folder: notesFolder,
    });
    await using second = await createTestEnvironment({
      plugin: noteTaker,
      manifest,
      folder: notesFolder,
    });

    await upload(first, 'First.pdf');
    await first.settle();
    await second.db.insert(notes).values({ documentId: crypto.randomUUID(), text: 'Second' });

    expect(
      (await first.db.select({ text: notes.text }).from(notes)).map((row) => row.text),
    ).toEqual(['Got First.pdf']);
    expect(
      (await second.db.select({ text: notes.text }).from(notes)).map((row) => row.text),
    ).toEqual(['Second']);
  });

  it('runs the migrations once per test process', slow, async () => {
    // The migration stamps its database with a random value, so copies of one run show the same.
    const folder = await pluginFolder({
      '0000_notes': notesMigration,
      '0001_stamp': `DO $stamp$ BEGIN EXECUTE format('CREATE VIEW "stamp" AS SELECT %L::text AS "stamp"', gen_random_uuid()); END $stamp$;`,
    });
    const stampOf = async () => {
      await using ps = await createTestEnvironment({ plugin: noteTaker, manifest, folder });
      return (await ps.db.execute(sql`SELECT stamp FROM stamp`)).rows;
    };

    const first = await stampOf();

    expect(first).toEqual([{ stamp: expect.any(String) as string }]);
    expect(await stampOf()).toEqual(first);
  });

  it('gets PostgreSQL’s “permission denied” for PaperStack’s own tables', slow, async () => {
    const { plugin, errors } = failingPlugin((ctx) =>
      ctx.db.execute(sql`SELECT * FROM public.documents`),
    );
    await using ps = await createTestEnvironment({ plugin, manifest, folder: notesFolder });

    await upload(ps);
    await ps.settle();

    expect(errors.map((error) => String(causeOf(error)))).toEqual([
      'error: permission denied for schema public',
    ]);
  });

  it('can’t make tables outside its own schema', slow, async () => {
    const { plugin, errors } = failingPlugin((ctx) =>
      ctx.db.execute(sql`CREATE TABLE public.mine (id int)`),
    );
    await using ps = await createTestEnvironment({ plugin, manifest, folder: notesFolder });

    await upload(ps);
    await ps.settle();

    expect(errors.map((error) => String(causeOf(error)))).toEqual([
      'error: permission denied for schema public',
    ]);
  });

  it(
    'fails a transaction at its start while the switch is on, and works once it is off',
    slow,
    async () => {
      const { plugin, errors } = failingPlugin((ctx) =>
        ctx.db.transaction((tx) =>
          tx.insert(notes).values({ documentId: crypto.randomUUID(), text: 'Kept?' }),
        ),
      );
      await using ps = await createTestEnvironment({ plugin, manifest, folder: notesFolder });

      ps.failDatabase(new Error('Connection terminated unexpectedly'));
      await upload(ps, 'Lost.pdf');
      await ps.settle();
      ps.failDatabase();
      await upload(ps, 'Kept.pdf');
      await ps.settle();

      expect(errors.map(String)).toEqual(['Error: Connection terminated unexpectedly']);
      expect(await ps.db.select({ text: notes.text }).from(notes)).toEqual([{ text: 'Kept?' }]);
    },
  );

  it(
    'makes the plugin’s statements fail with the chosen error while the switch is on',
    slow,
    async () => {
      const { plugin, errors } = failingPlugin((ctx) =>
        ctx.db.insert(notes).values({ documentId: crypto.randomUUID(), text: 'Kept?' }),
      );
      await using ps = await createTestEnvironment({ plugin, manifest, folder: notesFolder });

      ps.failDatabase(new Error('Connection terminated unexpectedly'));
      await upload(ps, 'Lost.pdf');
      await ps.settle();
      ps.failDatabase();
      await upload(ps, 'Kept.pdf');
      await ps.settle();

      expect(errors.map((error) => String(causeOf(error)))).toEqual([
        'Error: Connection terminated unexpectedly',
      ]);
      expect((await ps.db.select({ text: notes.text }).from(notes)).map((row) => row.text)).toEqual(
        ['Kept?'],
      );
    },
  );

  it(
    'reads rows as node-postgres does, a transaction keeping to one organization',
    slow,
    async () => {
      await using ps = await createTestEnvironment({
        plugin: noteTaker,
        manifest,
        folder: notesFolder,
      });

      const documentId = crypto.randomUUID();
      await ps.db.transaction(async (tx) => {
        await tx.insert(notes).values({ documentId, text: 'One' });
        await tx.insert(notes).values({ documentId, text: 'Two' });
      });

      const counted = await ps.db.execute(
        sql`SELECT count(*) AS count, array_agg(text ORDER BY text) AS texts FROM notes`,
      );
      expect(counted.rows).toEqual([{ count: '2', texts: ['One', 'Two'] }]);
      const [found] = await ps.db.select().from(notes).where(eq(notes.text, 'One'));
      expect(found?.documentId).toBe(documentId);
    },
  );
});

describe('a plugin whose migrations PaperStack refuses', () => {
  it(
    'fails with the message an install shows when the table check refuses a table',
    slow,
    async () => {
      const folder = await pluginFolder({
        '0000_loose': 'CREATE TABLE "loose" ("id" uuid PRIMARY KEY);',
      });

      await expect(createTestEnvironment({ plugin: noteTaker, manifest, folder })).rejects.toThrow(
        'Note taker’s data couldn’t be set up, so it wasn’t installed: its table loose has no organization_id column',
      );
    },
  );

  it('fails with the message an install shows when a migration fails', slow, async () => {
    const folder = await pluginFolder({ '0000_broken': 'CREATE TABLE "broken" (id nonsense);' });

    await expect(createTestEnvironment({ plugin: noteTaker, manifest, folder })).rejects.toThrow(
      'Note taker’s data couldn’t be set up, so it wasn’t installed: its migration 0000_broken failed: type "nonsense" does not exist',
    );
  });

  it('fails as PaperStack can’t read a migrations folder without its journal', slow, async () => {
    const folder = await mkdtemp(join(tmpdir(), 'plugin-data-test-'));
    folders.push(folder);
    await mkdir(join(folder, 'migrations'));

    await expect(createTestEnvironment({ plugin: noteTaker, manifest, folder })).rejects.toThrow(
      'The plugin note-taker can’t be read: migrations/meta/_journal.json is missing or not valid JSON',
    );
  });
});

describe('a plugin that keeps no data', () => {
  it('gets PaperStack’s own error from ctx.db, and ps.db says why it can’t be used', async () => {
    const { plugin, errors } = failingPlugin((ctx) =>
      Promise.resolve().then(() => ctx.db.select()),
    );
    await using ps = await createTestEnvironment({ plugin, manifest });

    await upload(ps);
    await ps.settle();

    expect(errors.map(String)).toEqual([
      'Error: ctx.db can’t be used: this plugin keeps no data, as it ships no migrations.',
    ]);
    expect(() => ps.db).toThrow('ps.db can’t be used: the plugin note-taker keeps no data');
  });
});
