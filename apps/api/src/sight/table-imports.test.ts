import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every read and write of a document or folder for a person goes through Sight (see the ADR on
// folder access being decided in one place). This guard finds each api source file that imports
// the `documents`, `folders`, `document_versions` or `document_people` tables, so a new one can't slip past Sight
// unnoticed: it must be listed below with the reason it is safe.

const sourceFolder = join(import.meta.dirname, '..');

/** The tables whose rows Sight decides on. */
const watchedTables = ['documents', 'folders', 'documentVersions', 'documentPeople'];

const forPeople = 'reads and writes documents for a person through the Sight-taking filters';
const worker = 'worker: acts for no one';
const searchProvider = "search provider: leaves out the person's hidden folders in its own query";
const counts = 'document counts, through the Sight-taking filters';

/** Each file allowed to import a watched table, and why that is safe. */
const allowed: Record<string, string> = {
  'documents/document-in-use.ts': 'the Sight-taking document filters themselves',
  'documents/lock-document.ts': 'the document lock helper, which takes a Sight',
  'documents/documents.service.ts': forPeople,
  'documents/document-access.service.ts':
    "a document's access, checking Sight under the folder lock, for its managers only",
  'documents/document-tags.service.ts': forPeople,
  'documents/document-values.service.ts': forPeople,
  'documents/document-versions.service.ts': forPeople,
  'documents/file-text.service.ts': forPeople,
  'documents/plugin-text.service.ts':
    "saves a plugin's text for a version, finding the document through the Sight-taking lock",
  'documents/version-thumbnail.service.ts': forPeople,
  'documents/current-version.ts':
    "a document's current version, joined to documents already filtered",
  'documents/move-trim.ts':
    "trims limited documents' lists on a move, checking Sight under the folder lock",
  'documents/plugins-can-see.ts':
    'whether plugins can see a document, a column added to a query already filtered',
  'documents/filter-sql.ts': 'list filter conditions, added to a query already filtered',
  'documents/user-ref.ts': "a person's name and state, beside documents already filtered",
  'sight/sight.service.ts': 'Sight itself: reads the flat folder list to work out what is hidden',
  'events/plugins-may-see.ts':
    "stamps each saved event with whether plugins may hear it, from Sight's folders hidden from plugins",
  'audit/plugin-sight-entries.ts':
    "leaves a plugin's audit entries about what Sight hides from plugins out, from its hidden folders",
  'plugins/plugin-list-actions.ts':
    "a list action's selected documents, counted through the Sight-taking filters for the person and for plugins",
  'folders/seen-folder.ts': 'the folder lookup that checks Sight',
  'backups/backup-picture.ts':
    'the command-line backup, as System: reads every stored file key and the counts, for no person',
  'exports/export-builder.ts':
    "worker: checks that a version of the export's frozen picture, already read through Sight, still exists",
  'exports/export-details.ts':
    "an export's documents' and versions' details, read by id for those its frozen picture already holds through Sight",
  'exports/export-picture.ts':
    "an export's frozen picture, read for the person who started it through their Sight and the Sight-taking filters",
  'folders/folders.service.ts': 'the folder tree, checking Sight under the folder lock',
  'folders/folder-access.service.ts': "folders' access, checking Sight under the folder lock",
  'folders/limited-documents.ts':
    "the limited documents inside a folder, trimmed and listed by folders' access after it checks Sight",
  'folders/access-tree.ts':
    "the folder tree with its people for the nested access rules, read only by folders' access after it checks Sight",
  'search/postgres-search.ts': searchProvider,
  'search/postgres-conditions.ts': searchProvider,
  'search/snippets.ts': 'search snippets, only for documents the search provider found',
  'fields/field-values.ts': counts,
  'fields/fields.service.ts': counts,
  'tags/tags.service.ts': counts,
  'trash/trash.service.ts':
    'the trash, which keeps its own rules for documents in it; its clean-up of old documents is a worker that acts for no one',
  'uploads/duplicate-finder.ts': 'the "This file already exists" check',
  'file-texts/file-text-reader.ts': worker,
  'file-texts/save-file-text.ts': worker,
  'queue/version-catch-up.ts': worker,
  'queue/version-job-handler.ts': worker,
  'thumbnails/thumbnail-maker.ts': worker,
  'system/failed-deliveries.ts':
    'Settings → System for the Owner and Admins, who see every document: the titles of the documents whose events failed to be delivered',
  'system/failed-queue-items.ts':
    'Settings → System for the Owner and Admins, who see every document: the titles of versions with a failed job, and clearing their "gave up" mark on Retry',
};

/** The watched tables `source` imports (as values) from the database schema. */
function watchedImports(source: string): string[] {
  const imports = source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*'([^']*)'/g);
  return [...imports].flatMap(([, typeOnly, names = '', from = '']) => {
    if (typeOnly || !/database\/schema\/(index|documents|document-people)\.js$/.test(from))
      return [];
    return names
      .split(',')
      .map((name) => name.trim())
      .filter((name) => !name.startsWith('type '))
      .map((name) => name.split(/\s+as\s+/)[0] ?? '')
      .filter((name) => watchedTables.includes(name));
  });
}

/** The api source files (no tests, test helpers or the schema itself) importing a watched table. */
function importingFiles(): string[] {
  return readdirSync(sourceFolder, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter(
      (path) =>
        path.endsWith('.ts') &&
        !path.endsWith('.test.ts') &&
        !path.startsWith('testing/') &&
        !path.startsWith('database/schema/'),
    )
    .filter((path) => watchedImports(readFileSync(join(sourceFolder, path), 'utf8')).length > 0)
    .sort();
}

describe('the source-file guard on the documents and folders tables', () => {
  it('finds only files listed with the reason they are safe, and every listed file still imports one', () => {
    expect(importingFiles()).toEqual(Object.keys(allowed).sort());
  });

  it('gives every listed file a reason', () => {
    for (const reason of Object.values(allowed)) expect(reason.trim()).not.toBe('');
  });

  it.each([
    ['one table', `import { documents } from '../database/schema/index.js';`, ['documents']],
    [
      'tables among others, over several lines',
      `import {\n  documentTags,\n  documentVersions,\n  folders as f,\n} from '../database/schema/index.js';`,
      ['documentVersions', 'folders'],
    ],
    [
      "a document's people with access",
      `import { documentPeople } from '../database/schema/index.js';`,
      ['documentPeople'],
    ],
    [
      'the schema file itself',
      `import { folders } from '../database/schema/documents.js';`,
      ['folders'],
    ],
  ])('catches an import of %s', (_, source, tables) => {
    expect(watchedImports(source)).toEqual(tables);
  });

  it.each([
    ['a type only', `import type { documents } from '../database/schema/index.js';`],
    ['a type among names', `import { type documents, tags } from '../database/schema/index.js';`],
    ['other tables', `import { documentTags, tags } from '../database/schema/index.js';`],
    ['another module', `import { documents } from './documents.js';`],
  ])('lets %s pass', (_, source) => {
    expect(watchedImports(source)).toEqual([]);
  });
});
