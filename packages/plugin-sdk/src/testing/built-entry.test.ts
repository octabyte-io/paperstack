// The built `/testing` entry, as an author's project loads it: it names no private PaperStack
// package, a test environment left open never keeps the test process alive, and PGlite is loaded
// only for a plugin with plugin data, which says to install it when it's missing.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const packageFolder = new URL('../..', import.meta.url).pathname;
const testingFolder = join(packageFolder, 'dist/testing');

/** A script using the built entry as an author does, and never closing the environment. */
const forgetsToClose = `
import { createTestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';

const manifest = {
  name: 'left-open',
  version: '1.0.0',
  displayName: 'Left open',
  paperstack: '>=0.2.0',
  scopes: ['documents:read'],
  events: ['document.created'],
};
const plugin = {
  events: {
    'document.created': async (event, ctx) => {
      const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
      ctx.log.info('Read ' + document.fileName);
    },
  },
};
const ps = await createTestEnvironment({ plugin, manifest });
const file = new File(['%PDF-1.7'], 'Invoice.pdf', { type: 'application/pdf' });
await ps.person.documents.upload({ body: { file } });
await ps.settle();
console.log(ps.log.map((line) => line.message).join());
`;

/** Runs `script` as an author's test file, with `environment` added to its environment. */
async function runScript(script: string, environment: Record<string, string> = {}) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--input-type=module', '--eval', script],
    { cwd: packageFolder, timeout: 120_000, env: { ...process.env, ...environment } },
  );
  return stdout.trim();
}

/** A plugin folder with one migration, and one without any, made for these tests. */
let folders: { data: string; noData: string };

beforeAll(async () => {
  const data = await mkdtemp(join(tmpdir(), 'built-entry-data-'));
  await mkdir(join(data, 'migrations/meta'), { recursive: true });
  await writeFile(
    join(data, 'migrations/meta/_journal.json'),
    JSON.stringify({ entries: [{ tag: '0000_notes', when: 1 }] }),
  );
  await writeFile(
    join(data, 'migrations/0000_notes.sql'),
    `CREATE TABLE notes (id serial PRIMARY KEY, organization_id uuid NOT NULL DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid, text text NOT NULL);`,
  );
  folders = { data, noData: await mkdtemp(join(tmpdir(), 'built-entry-no-data-')) };
});

afterAll(async () => {
  await Promise.all(Object.values(folders).map((folder) => rm(folder, { recursive: true })));
});

/** A manifest and a plugin that notes each upload, through `ctx.db` when it keeps data. */
const notingPlugin = `
const manifest = {
  name: 'noting',
  version: '1.0.0',
  displayName: 'Noting',
  paperstack: '>=0.2.0',
  scopes: ['documents:read'],
  events: ['document.created'],
};
const plugin = {
  events: {
    'document.created': async (event, ctx) => {
      await ctx.db.execute(sql\`INSERT INTO notes (text) VALUES (\${event.subject.id})\`);
    },
  },
};
`;

/** A script that refuses to find PGlite, as in a project that hasn't installed it. */
const withoutPGlite = `
import { registerHooks } from 'node:module';

const asked = [];
registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith('@electric-sql/pglite')) return next(specifier, context);
    asked.push(specifier);
    const error = new Error("Cannot find package '@electric-sql/pglite' imported from " + context.parentURL);
    error.code = 'ERR_MODULE_NOT_FOUND';
    throw error;
  },
});
const { createTestEnvironment } = await import('@octabyte-io/paperstack-plugin-sdk/testing');
${notingPlugin}
const ps = await createTestEnvironment({ plugin: {}, manifest, folder: process.env.NO_DATA });
await ps.close();
console.log('Asked for PGlite ' + asked.length + ' times without plugin data');
await createTestEnvironment({ plugin, manifest, folder: process.env.DATA }).catch((error) => {
  console.log(error.message);
});
`;

/** A script whose plugin keeps data, never closing the environment. */
const leavesDataOpen = `
import { sql } from 'drizzle-orm';
import { createTestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';
${notingPlugin}
const ps = await createTestEnvironment({ plugin, manifest, folder: process.env.DATA });
const file = new File(['%PDF-1.7'], 'Invoice.pdf', { type: 'application/pdf' });
await ps.person.documents.upload({ body: { file } });
await ps.settle();
const { rows } = await ps.db.execute(sql\`SELECT count(*) AS notes FROM notes\`);
console.log('Notes: ' + rows[0].notes);
`;

describe('the built /testing entry', () => {
  it('names no @paperstack/* package', async () => {
    const files = await readdir(testingFolder, { recursive: true });
    const named: string[] = [];
    for (const file of files) {
      const path = join(testingFolder, file);
      if (!/\.(js|ts)$/u.test(file)) continue;
      if ((await readFile(path, 'utf8')).includes('@paperstack/')) named.push(file);
    }

    expect(files).toContain('index.js');
    expect(named).toEqual([]);
  });

  it(
    'lets a test process that never closed its environment end by itself',
    { timeout: 60_000 },
    async () => {
      await expect(runScript(forgetsToClose)).resolves.toBe('Read Invoice.pdf');
    },
  );

  it(
    'lets a test process end by itself with plugin data left open',
    { timeout: 120_000 },
    async () => {
      await expect(runScript(leavesDataOpen, { DATA: folders.data })).resolves.toBe('Notes: 1');
    },
  );

  it(
    'never loads PGlite without plugin data, and names it when plugin data needs it',
    { timeout: 120_000 },
    async () => {
      const said = await runScript(withoutPGlite, { DATA: folders.data, NO_DATA: folders.noData });

      expect(said.split('\n')).toEqual([
        'Asked for PGlite 0 times without plugin data',
        'The plugin noting keeps plugin data (it has a migrations/ folder), so its tests need @electric-sql/pglite, which isn’t installed: add it as a dev dependency, such as with npm install --save-dev "@electric-sql/pglite@0.5.8".',
      ]);
    },
  );
});
