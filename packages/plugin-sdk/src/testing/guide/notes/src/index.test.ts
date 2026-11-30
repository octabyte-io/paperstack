// The plugin data examples of the Developer guide's "Testing your plugin", run as written, on
// Notes. Its real migrations run on PGlite, which starts slowly the first time in a test file.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { createTestEnvironment, type TestEnvironment } from '../../../index.js';
import plugin, { notes } from './index.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as {
  scopes: string[];
};
const folder = fileURLToPath(new URL('..', import.meta.url));

/** Notes in a fresh organization, started from its folder, which holds its migrations. */
const start = () => createTestEnvironment({ plugin, manifest, folder });

// PGlite starts slowly, the first time in a test file most of all.
const slow = { timeout: 120_000 };

/** Uploads a made-up text file named `name` as the Owner. */
async function upload(ps: TestEnvironment, name: string) {
  const file = new File(['Made up'], name, { type: 'text/plain' });
  await ps.person.documents.upload({ body: { file } });
}

// Plugin data.
it('notes each new document in its own table', slow, async () => {
  await using ps = await start();
  await upload(ps, 'Invoice.txt');
  await ps.settle();
  const rows = await ps.db.select({ text: notes.text }).from(notes);
  expect(rows).toEqual([{ text: 'Got Invoice.txt' }]);
  expect(await ps.dbIn(crypto.randomUUID()).select().from(notes)).toEqual([]);
});

it('seeds a row with ps.db', slow, async () => {
  await using ps = await start();
  await ps.db.insert(notes).values({ text: 'Seeded' });
  expect(await ps.db.select({ text: notes.text }).from(notes)).toEqual([{ text: 'Seeded' }]);
});

it('fails its writes when the database is switched to fail', slow, async () => {
  await using ps = await start();
  ps.failDatabase(new Error('Connection lost'));
  await upload(ps, 'Invoice.txt');
  await ps.settle();
  expect(ps.failedEvents).toMatchObject([{ tries: 5 }]);
});
