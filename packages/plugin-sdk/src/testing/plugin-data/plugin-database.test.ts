import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { startPluginData } from './plugin-database.js';

// Every hook, event handler and job of the test environment works for its one organization, so
// the plugin can't reach a `ctx.db` with none known there; the one it would get is production's.
it(
  'gives a ctx.db that throws PaperStack’s own error where no organization is known',
  { timeout: 120_000 },
  async () => {
    const folder = await mkdtemp(join(tmpdir(), 'plugin-database-'));
    try {
      await mkdir(join(folder, 'migrations/meta'), { recursive: true });
      await writeFile(join(folder, 'migrations/meta/_journal.json'), '{"entries":[]}');
      const data = await startPluginData(
        { name: 'no-organization', displayName: 'No organization' },
        folder,
        import.meta.resolve('@electric-sql/pglite'),
      );
      try {
        const db = data.pluginDatabase(undefined);

        expect(() => db.execute(sql`select 1`)).toThrow(
          'ctx.db can’t be used here: no organization is known. Use it in a hook, an event handler or a job.',
        );
      } finally {
        await data.close();
      }
    } finally {
      await rm(folder, { recursive: true });
    }
  },
);
