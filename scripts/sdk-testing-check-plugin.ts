// The tiny plugin `pnpm sdk-testing-check` tests from the packed SDK: its manifest, its one
// migration, its code and one set of stories that the Vitest, Jest and `node:test` files each run.
// Plain JavaScript, so every runner takes it as it is, with no config and no compile step.

/** The plugin's name, which its install message names. */
export const pluginName = 'packed-notes';

const manifest = {
  name: pluginName,
  version: '1.0.0',
  displayName: 'Packed notes',
  paperstack: '>=0.1.0 <1.0.0',
  scopes: ['documents:read'],
  events: ['document.created'],
};

const migration = `CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"text" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "notes_document_idx" ON "notes" USING btree ("organization_id","document_id");
`;

const journal = {
  version: '7',
  dialect: 'postgresql',
  entries: [
    { idx: 0, version: '7', when: 1_760_000_000_000, tag: '0000_notes', breakpoints: true },
  ],
};

// On each upload it tries to tag the document, which its scopes don't allow, and notes the
// document's name and the refusal it got back in its own table.
const plugin = `import { PaperStackError } from '@octabyte-io/paperstack-api-client';
import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';
import { organizationId } from '@octabyte-io/paperstack-plugin-sdk/data';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';

export const notes = pgTable('notes', {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: organizationId(),
  documentId: uuid('document_id').notNull(),
  text: text().notNull(),
});

export default definePlugin({
  events: {
    'document.created': async (event, ctx) => {
      const document = await ctx.api.documents.get({ path: { id: event.subject.id } });
      const refused = await ctx.api.tags.create({ body: { name: 'Noted' } }).then(
        () => 'nothing',
        (error) => (error instanceof PaperStackError ? error.code : String(error)),
      );
      await ctx.db
        .insert(notes)
        .values({ documentId: document.id, text: \`Got \${document.fileName}, tagging refused: \${refused}\` });
    },
  },
});
`;

// Strict `node:assert` also proves, under Jest's vm context, that the rows are the test's own
// realm's objects, which it never counts as equal to another realm's.
const stories = `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { valueRules, yesNoRule } from '@octabyte-io/paperstack-plugin-sdk';
import { createTestEnvironment } from '@octabyte-io/paperstack-plugin-sdk/testing';

import plugin, { notes } from '../src/plugin.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

async function uploaded(ps) {
  const file = new File(['%PDF-1.7'], 'Invoice.pdf', { type: 'application/pdf' });
  const { id } = await ps.person.documents.upload({ body: { file } });
  await ps.settle();
  return id;
}

/** Each story's name and its test, which throws when it fails. */
export const stories = [
  [
    'the environment starts with the plugin on',
    async () => {
      await using ps = await createTestEnvironment({ plugin, manifest });
      assert.equal(ps.plugin.state, 'on');
      assert.equal((await ps.person.me.get()).user.name, 'Omar Ali');
    },
  ],
  [
    'plugin data works: the plugin writes a row that ps.db reads back',
    async () => {
      await using ps = await createTestEnvironment({ plugin, manifest });
      const id = await uploaded(ps);
      const rows = await ps.db.select({ documentId: notes.documentId }).from(notes);
      assert.deepEqual(rows, [{ documentId: id }]);
    },
  ],
  [
    'a refusal comes back as the real api gives it',
    async () => {
      await using ps = await createTestEnvironment({ plugin, manifest });
      await uploaded(ps);
      const refused = ps.apiCalls.filter((call) => call.status >= 400);
      assert.deepEqual(refused, [
        { method: 'POST', path: '/api/v1/tags', status: 403, code: 'insufficient_scope' },
      ]);
      const rows = await ps.db.select({ text: notes.text }).from(notes);
      assert.deepEqual(rows, [{ text: 'Got Invoice.pdf, tagging refused: insufficient_scope' }]);
    },
  ],
  [
    'the main entry checks a field value as the api does',
    () => {
      assert.equal(valueRules.number.parse(' 01234.50 '), '1234.50');
      assert.equal(valueRules.date.safeParse('2026-02-30').success, false);
      assert.equal(yesNoRule.safeParse('yes').success, false);
    },
  ],
];
`;

/** PGlite starts slowly, the first time in each test file most of all. */
const timeout = 120_000;

/** The project's files, by path, without its package.json. */
export const pluginFiles: Readonly<Record<string, string>> = {
  'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
  'migrations/0000_notes.sql': migration,
  'migrations/meta/_journal.json': `${JSON.stringify(journal, null, 2)}\n`,
  'src/plugin.js': plugin,
  'tests/stories.js': stories,
  'tests/vitest/plugin.test.js': `import { test } from 'vitest';

import { stories } from '../stories.js';

for (const [name, story] of stories) test(name, story, ${String(timeout)});
`,
  // Jest's own \`test\`, a global, in the ESM mode its flag turns on.
  'tests/jest/plugin.test.js': `import { stories } from '../stories.js';

for (const [name, story] of stories) test(name, story, ${String(timeout)});
`,
  'tests/node/plugin.test.js': `import { test } from 'node:test';

import { stories } from '../stories.js';

for (const [name, story] of stories) test(name, { timeout: ${String(timeout)} }, story);
`,
};
