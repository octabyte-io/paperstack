// Plugin data in `pnpm smoke` (scripts/smoke.ts), on the built images: the smoke stack starts with
// the older "Auto-tag by file type" (the built one before its newest plugin migration, see
// packages/config/older-plugin.js), which keeps one record of the PDF it tags. At the api and
// worker restart the real folder takes its place: the api upgrades the data as it starts, so the
// record is still there, the new column (the version number of the file tagged) exists, empty on
// that record and filled on the record of a new upload, and the plugin's two database logins exist.
import { olderAutoTagVersion } from '@paperstack/config/older-plugin';
import { composeOutput } from './smoke-compose.ts';
import { expectEqual, get, step } from './smoke-http.ts';
import { autoTagIsTurnedOn } from './smoke-plugin-events.ts';

/** Runs `sql` in the smoke stack's database and answers its rows, each its columns joined by `|`. */
async function rowsOf(sql: string): Promise<string[]> {
  const out = await composeOutput(
    'exec',
    '-T',
    'postgres',
    'psql',
    '-U',
    'paperstack',
    '-d',
    'paperstack',
    '-tA',
    '-c',
    sql,
  );
  return out.split('\n').filter((line) => line !== '');
}

/**
 * Auto-tag's records of document `documentId`: tag name and version number (empty when none, and
 * always empty from the older Auto-tag, `older`, whose table has no version number column yet).
 */
const recordsOf = (documentId: string, { older = false } = {}) =>
  rowsOf(
    `select tag_name, ${older ? "''" : "coalesce(version_number::text, '')"}
     from plugin_auto_tag.tagged_documents where document_id = '${documentId}'`,
  );

/** Whether Auto-tag's table has the version number column yet. */
const hasVersionColumn = async () =>
  (
    await rowsOf(
      `select 1 from information_schema.columns where table_schema = 'plugin_auto_tag'
       and table_name = 'tagged_documents' and column_name = 'version_number'`,
    )
  ).length === 1;

/** The installed Auto-tag's version, as the owner (`cookie`) sees it. */
async function installedVersion(cookie: string): Promise<string | undefined> {
  const answer = await get('/api/v1/plugins/auto-tag', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/plugins/auto-tag status');
  return (JSON.parse(answer.body) as { installed: { version: string } | null }).installed?.version;
}

/**
 * Before the restart: the older Auto-tag is installed and turned on (see `autoTagIsTurnedOn`) and
 * keeps one record of the PDF it tagged, in a table without the version number column (smoke.ts
 * puts the real folder in its place right before the restart). Answers the PDF's document id.
 */
export async function olderAutoTagIsTurnedOn(cookie: string): Promise<string> {
  const pdf = await autoTagIsTurnedOn(cookie);
  await step(`the older Auto-tag ${olderAutoTagVersion} keeps one record of the PDF`, async () => {
    expectEqual(await installedVersion(cookie), olderAutoTagVersion, 'installed version');
    expectEqual(await recordsOf(pdf, { older: true }), ['PDF|'], 'records of the PDF');
    expectEqual(await hasVersionColumn(), false, 'version number column');
  });
  return pdf;
}

/**
 * After the restart: the older record of the PDF `pdf` is still there, its version number empty,
 * the new column exists, the record of the PNG `png` uploaded after the restart holds its version
 * number, and the plugin's two logins exist.
 */
export async function autoTagIsUpgraded(cookie: string, pdf: string, png: string): Promise<void> {
  await step('the api upgraded Auto-tag’s data as it started, keeping its record', async () => {
    expectEqual(await installedVersion(cookie), '1.0.0', 'installed version');
    expectEqual(await hasVersionColumn(), true, 'version number column');
    // Tag existing documents may have tagged it again since, as the PDF tag was renamed.
    expectEqual((await recordsOf(pdf)).includes('PDF|'), true, 'older record of the PDF kept');
    expectEqual(await recordsOf(png), ['Image|1'], 'records of the PNG');
    expectEqual(
      await rowsOf(
        `select rolname from pg_roles where rolname like 'plugin\\_auto\\_tag%' order by rolname`,
      ),
      ['plugin_auto_tag', 'plugin_auto_tag_owner'],
      'Auto-tag’s database logins',
    );
  });
}
