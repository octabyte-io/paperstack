// AI's migrations bring rows written before them through, on a real PostgreSQL (PGlite): rows as
// AI's first migration shaped them get, from the second, the version each suggestion's run read
// (from the document's run row) and a "newer words" mark that is off; from the third, a run that
// ended only as "no words" or "couldn't read" is gone, so its document reads as having no run.
import { readFileSync } from 'node:fs';

import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

import journal from '../migrations/meta/_journal.json' with { type: 'json' };
import { slow } from '../testing/ai.js';

/** Runs AI's migration number `index` (as its journal lists them) on `db`, statement by statement. */
async function migrate(db: PGlite, index: number): Promise<void> {
  const entry = journal.entries[index];
  if (entry === undefined) throw new Error(`AI has no migration ${String(index)}.`);
  const file = new URL(`../migrations/${entry.tag}.sql`, import.meta.url);
  for (const statement of readFileSync(file, 'utf8').split('--> statement-breakpoint')) {
    await db.exec(statement);
  }
}

const organization = '0b8f5c0e-1d2a-4c3b-9e4f-5a6b7c8d9e01';
const invoice = {
  document: '1c9f6d1f-2e3b-4d4c-8f5a-6b7c8d9e0f12',
  version: '2d0a7e2a-3f4c-4e5d-9a6b-7c8d9e0f1a23',
};
const blank = {
  document: '3e1b8f3b-4a5d-4f6e-8b7c-8d9e0f1a2b34',
  version: '4f2c9a4c-5b6e-4a7f-9c8d-9e0f1a2b3c45',
};

describe('AI’s migrations', slow, () => {
  it('give rows from before them their suggestion’s version and an unset newer-words mark', async () => {
    const db = new PGlite();
    await migrate(db, 0);
    // As AI's first migration left them: an invoice whose run on version 1 made a title and a description (one
    // accepted), and a blank file whose run ended with no words; plus a suggestion of a version
    // no run of the document read.
    await db.exec(`
      INSERT INTO ai_runs (organization_id, document_id, version_id, version_number, state, started_how, finished_at)
      VALUES ('${organization}', '${invoice.document}', '${invoice.version}', 1, 'done', 'upload', now()),
             ('${organization}', '${blank.document}', '${blank.version}', 1, 'no_words', 'upload', now());
      INSERT INTO ai_suggestions (organization_id, document_id, version_number, kind, value, state)
      VALUES ('${organization}', '${invoice.document}', 1, 'title', 'Invoice 1042 from Acme', 'accepted'),
             ('${organization}', '${invoice.document}', 1, 'description', 'An invoice for paper.', 'suggested'),
             ('${organization}', '${invoice.document}', 2, 'title', 'Invoice 1042, corrected', 'suggested');
    `);

    await migrate(db, 1);

    const suggestions = await db.query(
      'SELECT kind, value, state, version_number, version_id FROM ai_suggestions ORDER BY version_number, kind DESC',
    );
    expect(suggestions.rows).toEqual([
      {
        kind: 'title',
        value: 'Invoice 1042 from Acme',
        state: 'accepted',
        version_number: 1,
        version_id: invoice.version,
      },
      {
        kind: 'description',
        value: 'An invoice for paper.',
        state: 'suggested',
        version_number: 1,
        version_id: invoice.version,
      },
      {
        kind: 'title',
        value: 'Invoice 1042, corrected',
        state: 'suggested',
        version_number: 2,
        version_id: null,
      },
    ]);
    const runs = await db.query(
      'SELECT document_id, state, newer_words FROM ai_runs ORDER BY state',
    );
    expect(runs.rows).toEqual([
      { document_id: invoice.document, state: 'done', newer_words: false },
      { document_id: blank.document, state: 'no_words', newer_words: false },
    ]);
    await db.close();
  });

  it('take away runs that only said the file had no words or couldn’t be read', async () => {
    const db = new PGlite();
    await migrate(db, 0);
    const unreadable = {
      document: '5a3d0b5d-6c7f-4b8a-8d9e-0f1a2b3c4d56',
      version: '6b4e1c6e-7d8a-4c9b-9e0f-1a2b3c4d5e67',
    };
    // As AI's first migration left them: a done invoice with its suggestion, a blank file whose run ended with
    // no words, and a file PaperStack couldn't read.
    await db.exec(`
      INSERT INTO ai_runs (organization_id, document_id, version_id, version_number, state, started_how, finished_at)
      VALUES ('${organization}', '${invoice.document}', '${invoice.version}', 1, 'done', 'upload', now()),
             ('${organization}', '${blank.document}', '${blank.version}', 1, 'no_words', 'upload', now()),
             ('${organization}', '${unreadable.document}', '${unreadable.version}', 1, 'unreadable', 'upload', now());
      INSERT INTO ai_suggestions (organization_id, document_id, version_number, kind, value, state)
      VALUES ('${organization}', '${invoice.document}', 1, 'title', 'Invoice 1042 from Acme', 'accepted');
    `);

    await migrate(db, 1);
    await migrate(db, 2);

    const runs = await db.query('SELECT document_id, state FROM ai_runs');
    expect(runs.rows).toEqual([{ document_id: invoice.document, state: 'done' }]);
    const suggestions = await db.query('SELECT value, version_id FROM ai_suggestions');
    expect(suggestions.rows).toEqual([
      { value: 'Invoice 1042 from Acme', version_id: invoice.version },
    ]);
    await db.close();
  });
});
