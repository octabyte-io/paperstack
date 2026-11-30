import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../database/migrate.js';
import { addDocuments } from '../testing/documents.js';
import { migrateUpTo } from '../testing/migrations.js';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  type TestDatabase,
} from '../testing/postgres.js';
import { addOwner } from '../testing/users.js';

/** Every text row, as the columns an install from before plugin text had, plus `more`. */
const rows = (url: string, more = '') =>
  queryTestDatabase(
    url,
    `select version_id::text, source, body, cut, failed_at is not null as failed,
            tsv = to_tsvector(config, body) as indexed ${more}
     from document_version_texts order by body`,
  );

describe('upgrading an install that has file text from before plugin text was kept', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await startEmptyTestDatabase();
  });

  afterAll(async () => {
    await database.stop();
  });

  it('leaves every file text row as it was, with no plugin name', async () => {
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0061_audit_through_plugin');
    const [read, failed] = await addDocuments(url, await addOwner(url), 2);
    await queryTestDatabase(
      url,
      `insert into document_version_texts (version_id, source, organization_id, config, body, tsv, cut)
       select id, 'file', organization_id, 'search_words', 'Lease', to_tsvector('search_words', 'Lease'), true
       from document_versions where document_id = $1`,
      [read],
    );
    await queryTestDatabase(
      url,
      `insert into document_version_texts (version_id, source, organization_id, config, body, failed_at)
       select id, 'file', organization_id, 'search_words', '', now()
       from document_versions where document_id = $1`,
      [failed],
    );
    const before = await rows(url);

    await migrateDatabase(url);

    expect(before).toHaveLength(2);
    expect(await rows(url, ', plugin_name as "pluginName"')).toEqual(
      before.map((row) => ({ ...row, pluginName: '' })),
    );
  });
});
