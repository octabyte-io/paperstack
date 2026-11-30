import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { createS3Storage, type S3StorageSettings } from '@paperstack/storage';
import type { TestGarage } from '@paperstack/storage/testing';
import { queryTestDatabase } from './postgres.js';

/**
 * Everything an install holds, to compare one install with another (a round trip through a
 * backup): every table's rows in the core and in every plugin schema, every stored file's SHA-256,
 * and the files of the plugins and OCR languages folders with their SHA-256.
 */
export interface InstallPicture {
  /** Each table's rows as JSON, sorted, by `schema.table`. */
  tables: Record<string, string[]>;
  /** Each stored file's SHA-256, by storage key. */
  files: Record<string, string>;
  /** Each file of the plugins folder's SHA-256, by its path inside the folder. */
  plugins: Record<string, string>;
  /** Each file of the OCR languages folder's SHA-256, by its path inside the folder. */
  ocrLanguages: Record<string, string>;
}

/** Where an install keeps what its picture shows. */
interface InstallPlaces {
  databaseUrl: string;
  /** The local storage folder. */
  storageFolder: string;
  /** The S3 bucket on the test Garage the install keeps its files in, in place of the folder. */
  bucket?: { garage: TestGarage; settings: S3StorageSettings };
  pluginsFolder: string;
  ocrLanguagesFolder: string;
}

/** The picture of the install kept in `places` now. */
export async function installPicture(places: InstallPlaces): Promise<InstallPicture> {
  const tables: Record<string, string[]> = {};
  const found = await queryTestDatabase(
    places.databaseUrl,
    `select table_schema as schema, table_name as name from information_schema.tables
     where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')
     order by 1, 2`,
  );
  for (const { schema, name } of found) {
    const rows = await queryTestDatabase(
      places.databaseUrl,
      `select to_jsonb(t)::text as row from "${String(schema)}"."${String(name)}" t`,
    );
    tables[`${String(schema)}.${String(name)}`] = rows.map(({ row }) => String(row)).sort();
  }
  return {
    tables,
    files: places.bucket
      ? await bucketSums(places.bucket.garage, places.bucket.settings)
      : await sumsOf(places.storageFolder, (path) => !path.startsWith('.tmp/')),
    plugins: await sumsOf(places.pluginsFolder),
    ocrLanguages: await sumsOf(places.ocrLanguagesFolder),
  };
}

/** The SHA-256 of every file in `folder` and below that `keep` keeps, by its `/`-path inside. */
async function sumsOf(
  folder: string,
  keep: (path: string) => boolean = () => true,
): Promise<Record<string, string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  const sums: [string, string][] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const path = relative(folder, full).split(sep).join('/');
    if (!keep(path)) continue;
    sums.push([
      path,
      createHash('sha256')
        .update(await readFile(full))
        .digest('hex'),
    ]);
  }
  return Object.fromEntries(sums.sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The SHA-256 of every stored file in the bucket `settings` names, by key (the boot probe left out). */
async function bucketSums(
  garage: TestGarage,
  settings: S3StorageSettings,
): Promise<Record<string, string>> {
  const storage = createS3Storage(settings);
  const keys = (await garage.objectNames(settings.bucket)).filter((key) => !key.startsWith('.'));
  const sums: [string, string][] = [];
  for (const key of keys.sort()) {
    const hash = createHash('sha256');
    for await (const chunk of (await storage.download(key)).stream) hash.update(chunk as Buffer);
    sums.push([key, hash.digest('hex')]);
  }
  return Object.fromEntries(sums);
}

/** The tables whose rows a restore removes on purpose: sign-ins and unused one-time links. */
const removedTables = ['public.sessions', 'public.password_resets', 'public.verify_links'];

/**
 * What the picture `after` of an install restored from a backup of the picture `before` should be:
 * the same, but with sessions and unused links gone, the audit rows the restore `added`, and the
 * PaperStack versions the api's start after the swap moved.
 */
export function restoredPicture(
  before: InstallPicture,
  after: InstallPicture,
): { expected: InstallPicture; added: string[] } {
  const audit = 'public.audit_entries';
  const versions = 'public.paperstack_versions';
  const added = (after.tables[audit] ?? []).filter(
    (row) => !(before.tables[audit] ?? []).includes(row),
  );
  const expected = {
    ...before,
    tables: {
      ...before.tables,
      ...Object.fromEntries(removedTables.map((name) => [name, []])),
      [audit]: [...(before.tables[audit] ?? []), ...added].sort(),
      [versions]: after.tables[versions] ?? [],
    },
  };
  return { expected, added };
}
