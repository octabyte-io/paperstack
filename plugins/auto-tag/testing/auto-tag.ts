// Auto-tag's own test helpers on the SDK's test environment, shared by its test files: start it,
// upload and version files, and read back tags and its records.
import { readFileSync } from 'node:fs';

import {
  createTestEnvironment,
  type TestEnvironment,
  type TestSettings,
} from '@octabyte-io/paperstack-plugin-sdk/testing';
import { asc } from 'drizzle-orm';

import { taggedDocuments } from '../src/data/tagged-documents.js';
import autoTag from '../src/index.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as {
  scopes: string[];
};

// PGlite starts slowly, the first time in a test file most of all.
export const slow = { timeout: 60_000 };

/** Auto-tag installed and on in a fresh organization, with `scopes` approved and `settings` saved. */
export const startAutoTag = ({
  scopes = manifest.scopes,
  settings = {},
}: { scopes?: string[]; settings?: TestSettings } = {}) =>
  createTestEnvironment({ plugin: autoTag, manifest: { ...manifest, scopes }, settings });

const fileOf = (name: string, type: string) => new File(['made up'], name, { type });

/** Uploads file `name` of type `type` as the Owner, and answers its document's id. */
export async function upload(ps: TestEnvironment, name: string, type = 'application/pdf') {
  const { id } = await ps.person.documents.upload({ body: { file: fileOf(name, type) } });
  return id;
}

/** Adds a new version of document `id`: file `name` of type `type`. */
export async function newVersion(ps: TestEnvironment, id: string, name: string, type: string) {
  await ps.person.versions.add({ path: { id }, body: { file: fileOf(name, type) } });
}

/** The names of the tags document `id` has, A to Z. */
export async function tagsOn(ps: TestEnvironment, id: string) {
  const document = await ps.person.documents.get({ path: { id } });
  return document.tags.map((tag) => tag.name).sort();
}

/** Each tag `name` the Owner makes and puts on document `id`. */
export async function putTags(ps: TestEnvironment, id: string, names: readonly string[]) {
  for (const name of names) {
    const tag = await ps.person.tags.create({ body: { name } });
    await ps.person.documents.addTag({ path: { id, tagId: tag.id } });
  }
}

/** The records auto-tag keeps, oldest first, as `db` (its organization's by default) reads them. */
export const records = (ps: TestEnvironment, db = ps.db) =>
  db
    .select({
      documentId: taggedDocuments.documentId,
      tagName: taggedDocuments.tagName,
      reason: taggedDocuments.reason,
      versionNumber: taggedDocuments.versionNumber,
    })
    .from(taggedDocuments)
    .orderBy(asc(taggedDocuments.taggedAt));

/** Keeps `count` made-up PDF records ("Tag 1" on) of document `documentId`, a minute apart. */
export async function keepRecords(
  ps: TestEnvironment,
  documentId: string,
  count: number,
  db = ps.db,
) {
  const start = Date.parse('2026-01-01T00:00:00Z');
  await db.insert(taggedDocuments).values(
    Array.from({ length: count }, (_, n) => ({
      documentId,
      tagName: `Tag ${String(n + 1)}`,
      reason: 'File type is PDF',
      versionNumber: n + 1,
      taggedAt: new Date(start + n * 60_000),
    })),
  );
}
