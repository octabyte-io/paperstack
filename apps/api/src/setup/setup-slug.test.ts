import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { SetupCode } from './setup-code.js';
import { emptyDatabaseSql } from '../testing/audit.js';

// Nothing shows the slug yet, so these read it straight from the database after setup.
describe('the slug setup gives the organization', () => {
  let database: TestDatabase;
  let api: INestApplication | undefined;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  /** Sets up a fresh install with this organization name and answers the slug it was given. */
  async function setUpAs(organizationName: string): Promise<unknown> {
    await sql(emptyDatabaseSql);
    const started = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders(),
    });
    api = started;
    const response = await fetch(`${await started.getUrl()}/api/v1/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        organizationName,
        ownerName: 'Ann Lee',
        email: 'ann@example.com',
        password: 'correct horse battery staple',
        setupCode: started.get(SetupCode).shown,
      }),
    });
    expect(response.status).toBe(201);
    const [organization] = await sql('select slug from organizations');
    return organization?.slug;
  }

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
  });

  afterEach(async () => {
    await api?.close();
    api = undefined;
  });

  afterAll(async () => {
    await database.stop();
  });

  it('makes it from the name: plain letters, lowercase, one dash per run of anything else', async () => {
    expect(await setUpAs('Café Müller & Söhne GmbH')).toBe('cafe-muller-sohne-gmbh');
  });

  it('cuts it to 50 characters without leaving a dash at the end', async () => {
    expect(await setUpAs(`${'a'.repeat(49)} b${'c'.repeat(40)}`)).toBe('a'.repeat(49));
  });

  it.each([
    ['an Arabic-only name', 'شركة الوثائق'],
    ['an emoji-only name', '📄📁✨'],
    ['a name too short', 'AB'],
    ['a reserved word', 'Admin'],
  ])('falls back to org- and 6 random letters or digits for %s', async (_, name) => {
    expect(await setUpAs(name)).toMatch(/^org-[a-z0-9]{6}$/);
  });
});
