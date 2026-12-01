import { existsSync } from 'node:fs';
import { cp, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { SecretsKey } from '../secrets/secrets.js';
import { migratePluginUpTo, migrateUpTo } from './migrations.js';
import { claimPluginName } from './plugin-names.js';
import {
  copyTestDatabase,
  queryTestDatabase,
  startEmptyTestDatabase,
  type TestDatabase,
} from './postgres.js';
import { testStorageFolder } from './storage-folders.js';
import { testSecretsKey } from './test-api-env.js';

// Upgrade checks start from frozen SQL fills of each stage, copied at every stage end (ADR 0132).
// One line per stage (v0.1 to v0.12), then per published release: the stage's last core migration and the
// last migration of each data-keeping plugin that existed then. Each line has a fill folder beside
// the upgrade checks, `database/starting-points/<name>/`: `fill.sql`, plain SQL against that
// stage's own tables, and `files/`, the stored files it names, by storage key. Both are FROZEN once
// the line is here: they are the record of what that version left behind.

/** A data-keeping plugin a line can name. */
export type WalkPlugin = 'autoTag' | 'ocr' | 'ai';

/** Where a stage or release ended. */
export interface StartingPoint {
  /** The stage or release, such as `v0.1`. Also its fill folder's name. */
  name: string;
  /** Its last core migration's tag. */
  core: string;
  /** The last migration of Auto-tag, OCR and AI then, by plugin; left out before a plugin existed. */
  plugins: Partial<Record<WalkPlugin, string>>;
}

/** Every starting point, oldest first. Add a line here and its fill folder; never change one. */
export const startingPoints: readonly StartingPoint[] = [
  { name: 'v0.1', core: '0003_documents', plugins: {} },
  { name: 'v0.2', core: '0014_organization_logo', plugins: {} },
  { name: 'v0.3', core: '0018_folders', plugins: {} },
  { name: 'v0.4', core: '0030_select_filter', plugins: {} },
  { name: 'v0.5', core: '0034_version_restored_from', plugins: {} },
  { name: 'v0.6', core: '0037_file_texts', plugins: {} },
  { name: 'v0.7', core: '0043_document_access', plugins: {} },
  { name: 'v0.8', core: '0048_event_subject_kinds', plugins: {} },
  { name: 'v0.9', core: '0057_plugin_job_retries', plugins: { autoTag: '0001_file_version' } },
  { name: 'v0.10', core: '0061_audit_through_plugin', plugins: { autoTag: '0001_file_version' } },
  {
    name: 'v0.11',
    core: '0063_job_items_added',
    plugins: { autoTag: '0001_file_version', ocr: '0004_missing_languages' },
  },
  {
    name: 'v0.12',
    core: '0071_unfinished_upgrades',
    plugins: {
      autoTag: '0001_file_version',
      ocr: '0004_missing_languages',
      ai: '0008_runs_of_list_actions',
    },
  },
  {
    name: 'v1.0.0',
    core: '0071_unfinished_upgrades',
    plugins: {
      autoTag: '0001_file_version',
      ocr: '0004_missing_languages',
      ai: '0008_runs_of_list_actions',
    },
  },
  {
    name: 'v1.0.1',
    core: '0071_unfinished_upgrades',
    plugins: {
      autoTag: '0001_file_version',
      ocr: '0004_missing_languages',
      ai: '0008_runs_of_list_actions',
    },
  },
];

/**
 * Each plugin a line can name: the name the fills install it under, one no other test file uses
 * (a plugin's database logins belong to the whole test Postgres, see `claimPluginName`), and its
 * folder in the repo's `plugins/`.
 */
export const walkPlugins: Record<WalkPlugin, { name: string; folder: 'auto-tag' | 'ocr' | 'ai' }> =
  {
    autoTag: { name: 'walk-auto-tag', folder: 'auto-tag' },
    ocr: { name: 'walk-ocr', folder: 'ocr' },
    ai: { name: 'walk-ai', folder: 'ai' },
  };

const pluginFolder = (plugin: WalkPlugin) =>
  fileURLToPath(new URL(`../../../../plugins/${walkPlugins[plugin].folder}`, import.meta.url));

/** Brings the data of each plugin `point` names up to its last migration then. */
async function migratePluginsUpTo(url: string, point: StartingPoint): Promise<void> {
  for (const [plugin, lastTag] of Object.entries(point.plugins) as [WalkPlugin, string][]) {
    const { name } = walkPlugins[plugin];
    await claimPluginName(name);
    await migratePluginUpTo(url, {
      name,
      pluginFolder: pluginFolder(plugin),
      lastTag,
      key: new SecretsKey(testSecretsKey),
    });
  }
}

const fillFolder = (point: StartingPoint) =>
  fileURLToPath(new URL(`../database/starting-points/${point.name}/`, import.meta.url));

/** A starting point's database and stored files, as that stage left them. */
export interface StageCopy {
  point: StartingPoint;
  /** A copy of the walk's database at the end of the stage, with every fill up to it. */
  database: TestDatabase;
  /** A local storage folder holding every file the fills up to this stage name. */
  storageFolder: string;
}

/**
 * Walks one test database along `points` (oldest first): migrates it up to each line (core, then
 * each plugin it names, its logins' passwords from the test secrets key), runs that line's fill,
 * and keeps a template copy of it with a storage folder of the files so far. Answers the copies,
 * oldest first; the caller stops them.
 */
export async function walkStartingPoints(
  points: readonly StartingPoint[] = startingPoints,
): Promise<StageCopy[]> {
  const walk = await startEmptyTestDatabase();
  const copies: StageCopy[] = [];
  try {
    const url = walk.getConnectionUri();
    const filled: StartingPoint[] = [];
    for (const point of points) {
      await migrateUpTo(url, point.core);
      await migratePluginsUpTo(url, point);
      await queryTestDatabase(url, await readFile(`${fillFolder(point)}fill.sql`, 'utf8'));
      filled.push(point);
      const storageFolder = testStorageFolder();
      // A fill that stores no file has no `files/` folder.
      for (const each of filled.filter((one) => existsSync(`${fillFolder(one)}files`)))
        await cp(`${fillFolder(each)}files`, storageFolder, { recursive: true });
      copies.push({ point, database: await copyTestDatabase(walk), storageFolder });
    }
    return copies;
  } catch (error) {
    await Promise.all(copies.map(({ database }) => database.stop()));
    throw error;
  } finally {
    await walk.stop();
  }
}
