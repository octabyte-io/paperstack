import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import journal from '../../drizzle/meta/_journal.json' with { type: 'json' };
import { startApi } from '../start-api.js';
import { migrateDatabase } from './migrate.js';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  type TestDatabase,
} from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { addOwner } from '../testing/users.js';

const appliedMigrations = (databaseUrl: string) =>
  queryTestDatabase(
    databaseUrl,
    'select created_at::text as created_at from drizzle.__drizzle_migrations order by id',
  );

const uuidv7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const initMigration = journal.entries.find((entry) => entry.tag === '0000_init');

describe('migrating the database on boot', () => {
  const databases: TestDatabase[] = [];
  const apis: INestApplication[] = [];

  /** Each test gets its own empty database. */
  const freshDatabase = async () => {
    const database = await startEmptyTestDatabase();
    databases.push(database);
    return database.getConnectionUri();
  };

  const boot = async (databaseUrl: string) => {
    const api = await startApi(testApiEnv(databaseUrl));
    apis.push(api);
    return api;
  };

  afterAll(async () => {
    await Promise.all(apis.map((api) => api.close()));
    await Promise.all(databases.map((database) => database.stop()));
  });

  it('records the init migration in Drizzle’s tracking table', async () => {
    const url = await freshDatabase();

    await boot(url);

    expect(initMigration).toBeDefined();
    expect(await appliedMigrations(url)).toContainEqual({
      created_at: String(initMigration?.when),
    });
  });

  it('boots a second time against the same database and applies nothing', async () => {
    const url = await freshDatabase();
    await boot(url);
    const afterFirstBoot = await appliedMigrations(url);

    await boot(url);

    expect(await appliedMigrations(url)).toEqual(afterFirstBoot);
  });

  it('boots two apis at once against one fresh database', async () => {
    const url = await freshDatabase();

    const [first, second] = await Promise.all([boot(url), boot(url)]);

    for (const api of [first, second]) {
      expect((await fetch(`${await api.getUrl()}/api/ready`)).status).toBe(200);
    }
    expect(await appliedMigrations(url)).toHaveLength(journal.entries.length);
  });

  it('gives organizations made before slugs existed a slug from their name at boot', async () => {
    const url = await freshDatabase();
    await migrateDatabase(url);
    await queryTestDatabase(
      url,
      `insert into organizations (name, slug) values ('Kept', 'kept-as-is'), ('Café Müller & Söhne GmbH', null), ('Admin', null)`,
    );

    await boot(url);

    expect(
      await queryTestDatabase(url, 'select name, slug from organizations order by name'),
    ).toEqual([
      { name: 'Admin', slug: expect.stringMatching(/^org-[a-z0-9]{6}$/) as unknown },
      { name: 'Café Müller & Söhne GmbH', slug: 'cafe-muller-sohne-gmbh' },
      { name: 'Kept', slug: 'kept-as-is' },
    ]);
  });

  it('gives a second organization whose name makes a taken slug a random one instead', async () => {
    const url = await freshDatabase();
    await migrateDatabase(url);
    await queryTestDatabase(
      url,
      `insert into organizations (name, slug) values ('Acme', 'acme'), ('ACME', null), ('acme!', null)`,
    );

    await boot(url);

    const slugs = await queryTestDatabase(
      url,
      `select slug from organizations where name <> 'Acme'`,
    );
    expect(slugs).toEqual([
      { slug: expect.stringMatching(/^org-[a-z0-9]{6}$/) as unknown },
      { slug: expect.stringMatching(/^org-[a-z0-9]{6}$/) as unknown },
    ]);
  });

  it("indexes each organization's versions by their SHA-256, for the duplicate check", async () => {
    const url = await freshDatabase();

    await boot(url);

    expect(
      await queryTestDatabase(
        url,
        `select indexdef from pg_indexes where indexname = 'document_versions_sha256'`,
      ),
    ).toEqual([
      {
        indexdef:
          'CREATE INDEX document_versions_sha256 ON public.document_versions USING btree (organization_id, sha256)',
      },
    ]);
  });

  it('refuses to boot with a clear error when a migration fails', async () => {
    const url = await freshDatabase();
    // A tracking table Drizzle cannot read makes the migration fail.
    await queryTestDatabase(url, 'create schema drizzle');
    await queryTestDatabase(url, 'create table drizzle.__drizzle_migrations (id integer)');

    await expect(boot(url)).rejects.toThrow(
      /could not upgrade the database\. Nothing was changed.*\nStep that failed: checking the database before upgrading it\. The database said: column "created_at" does not exist\./,
    );
  });

  it('gives existing sessions a public id and keeps their cookies working', async () => {
    const url = await freshDatabase();
    await migrateUpTo(url, '0004_organization_slug');
    const owner = await addOwner(url);
    // Before: the row id was the token's SHA-256.
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await queryTestDatabase(
      url,
      `insert into sessions (id, user_id, created_at, last_seen_at, expires_at)
       values ($1, $2, now() - interval '2 hours', now() - interval '2 hours', now() + interval '1 day')`,
      [tokenHash, owner.userId],
    );

    const api = await boot(url);

    const rows = await queryTestDatabase(url, 'select id::text, token_hash from sessions');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash).toBe(tokenHash);
    expect(rows[0]?.id).toMatch(uuidv7);
    const me = await fetch(`${await api.getUrl()}/api/v1/me`, {
      headers: { cookie: `paperstack_session=${token}` },
    });
    expect(me.status).toBe(200);
  });
});

/**
 * Applies the committed migrations up to and including `lastTag` only, to build the database as an
 * older version left it.
 */
async function migrateUpTo(databaseUrl: string, lastTag: string): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), 'paperstack-migrations-'));
  await cp(fileURLToPath(new URL('../../drizzle', import.meta.url)), folder, { recursive: true });
  const last = journal.entries.findIndex((entry) => entry.tag === lastTag);
  const entries = journal.entries.slice(0, last + 1);
  await writeFile(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries }));
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await migrate(drizzle({ client }), { migrationsFolder: folder });
  } finally {
    await client.end();
  }
}
