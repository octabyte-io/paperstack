// An older "Auto-tag by file type", built from the real one, for the upgrade tests (the api's and the
// smoke script's): the version before its newest plugin migration. Nothing is kept by hand: the
// built folder is copied, its newest migration and its journal line dropped, its version lowered,
// and the built code's uses of the columns that migration added taken out (worked out from the
// migration itself), so the older code runs on the older data.
import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The version the older Auto-tag says it is. */
export const olderAutoTagVersion = '0.9.0';

/**
 * The JSON in the file at `path`.
 * @param {string} path
 * @returns {Promise<unknown>}
 */
async function readJson(path) {
  /** @type {unknown} */
  const value = JSON.parse(await readFile(path, 'utf8'));
  return value;
}

/**
 * The columns migration `sql` adds (`ADD COLUMN "version_number"`), each as its SQL name and the
 * camelCase name Drizzle code gives it (`versionNumber`).
 * @param {string} sql
 * @returns {{ column: string, property: string }[]}
 */
function addedColumns(sql) {
  return [...sql.matchAll(/ADD COLUMN "([a-z0-9_]+)"/g)].map(([, column = '']) => ({
    column,
    property: column.replace(/_([a-z0-9])/g, (_, letter = '') => String(letter).toUpperCase()),
  }));
}

/**
 * `code` without each line naming one of `columns` (as a property `versionNumber:` or the SQL
 * name), nor a one-line doc comment right above it.
 * @param {string} code
 * @param {{ column: string, property: string }[]} columns
 * @returns {string}
 */
function withoutColumns(code, columns) {
  const names = (/** @type {string} */ line) =>
    columns.some(
      ({ column, property }) =>
        line.includes(`'${column}'`) || new RegExp(`\\b${property}\\s*:`).test(line),
    );
  const lines = code.split('\n');
  const kept = lines.filter((line, index) => {
    if (names(line)) return false;
    const next = lines[index + 1];
    return !(/^\s*\/\*\*.*\*\/\s*$/.test(line) && next !== undefined && names(next));
  });
  return kept.join('\n');
}

/**
 * Every `.js` file under `folder`.
 * @param {string} folder
 * @returns {Promise<string[]>}
 */
async function scriptsIn(folder) {
  const entries = await readdir(folder, { recursive: true });
  return entries.filter((entry) => entry.endsWith('.js')).map((entry) => join(folder, entry));
}

/**
 * Writes into `target` (emptied first) the older Auto-tag made from the built one at `source`.
 * Throws when its newest migration adds no column the code uses, so a changed Auto-tag is noticed.
 * @param {string} source
 * @param {string} target
 * @returns {Promise<void>}
 */
export async function writeOlderAutoTag(source, target) {
  await rm(target, { recursive: true, force: true });
  for (const file of ['manifest.json', 'package.json', 'dist', 'migrations']) {
    await cp(join(source, file), join(target, file), { recursive: true });
  }
  const journalFile = join(target, 'migrations/meta/_journal.json');
  const journal = /** @type {{ entries: { tag: string }[] }} */ (await readJson(journalFile));
  const newest = journal.entries.pop();
  if (!newest) throw new Error('Auto-tag has no plugin migration to drop');
  await writeFile(journalFile, JSON.stringify(journal, null, 2));
  const migrationFile = join(target, `migrations/${newest.tag}.sql`);
  const columns = addedColumns(await readFile(migrationFile, 'utf8'));
  await rm(migrationFile);
  const manifestFile = join(target, 'manifest.json');
  const manifest = /** @type {Record<string, unknown>} */ (await readJson(manifestFile));
  await writeFile(
    manifestFile,
    JSON.stringify({ ...manifest, version: olderAutoTagVersion }, null, 2),
  );
  let changed = 0;
  for (const path of await scriptsIn(join(target, 'dist'))) {
    const code = await readFile(path, 'utf8');
    const older = withoutColumns(code, columns);
    if (older === code) continue;
    changed++;
    await writeFile(path, older);
  }
  if (changed === 0) {
    throw new Error(`Auto-tag's code uses nothing the migration ${newest.tag} adds`);
  }
}
