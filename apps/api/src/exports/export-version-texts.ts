import { asc, inArray, sql } from 'drizzle-orm';
import type { Queryable } from '../database/database.js';
import { documentVersionTexts } from '../database/schema/index.js';
import { isFileTextOf, isPluginTextOf } from '../file-texts/file-text-row.js';

// Which words of each exported version go under `text/` (ADR 0131), read through the frozen
// picture's snapshot: its file text and each plugin text that holds any words. Only which texts
// there are is read here, so the picture stays small; their words are read one by one as the ZIP
// is written.

/** One text of a version that holds words: its file text (`plugin` null), or a plugin's text. */
interface PictureText {
  /** The fixed name of the plugin that handed it in; `null` for the file text. */
  plugin: string | null;
}

/**
 * Why a version has no text in the ZIP: its file was not read yet, could not be read, or holds no
 * words (and no plugin handed in any).
 */
export type NoTextReason = 'not_read_yet' | 'could_not_be_read' | 'no_words';

/** A version's texts with words, file text first then plugins by name, or why it has none. */
export type VersionTexts =
  { texts: PictureText[]; noText: null } | { texts: []; noText: NoTextReason };

/** Most ids in one `in (...)` list, well below Postgres's limit of 65,535 parameters. */
const idsPerRead = 1000;

/** The texts of each of `versionIds`, by version id. */
export async function textsOf(
  db: Queryable,
  versionIds: readonly string[],
): Promise<Map<string, VersionTexts>> {
  const rows: { versionId: string; plugin: string | null; words: boolean; failed: boolean }[] = [];
  for (let at = 0; at < versionIds.length; at += idsPerRead) {
    rows.push(
      ...(await db
        .select({
          versionId: documentVersionTexts.versionId,
          plugin: sql<
            string | null
          >`case when ${documentVersionTexts.source} = 'plugin' then ${documentVersionTexts.pluginName} end`,
          words: sql<boolean>`${documentVersionTexts.body} <> ''`,
          failed: sql<boolean>`${documentVersionTexts.failedAt} is not null`,
        })
        .from(documentVersionTexts)
        .where(inArray(documentVersionTexts.versionId, versionIds.slice(at, at + idsPerRead)))
        // The file text (source `file`) before the plugins', the plugins' by name.
        .orderBy(asc(documentVersionTexts.source), asc(documentVersionTexts.pluginName))),
    );
  }
  const byVersion = Map.groupBy(rows, (row) => row.versionId);
  return new Map(
    versionIds.map((versionId): [string, VersionTexts] => {
      const found = byVersion.get(versionId) ?? [];
      const texts = found.filter((row) => row.words).map(({ plugin }) => ({ plugin }));
      if (texts.length > 0) return [versionId, { texts, noText: null }];
      const file = found.find((row) => row.plugin === null);
      const noText: NoTextReason =
        file === undefined ? 'not_read_yet' : file.failed ? 'could_not_be_read' : 'no_words';
      return [versionId, { texts: [], noText }];
    }),
  );
}

/**
 * The words of one text of version `versionId` (`plugin` null for its file text) as they are
 * now, or `undefined` when it is gone or holds none.
 */
export async function wordsOf(
  db: Queryable,
  versionId: string,
  plugin: string | null,
): Promise<string | undefined> {
  const [row] = await db
    .select({ body: documentVersionTexts.body })
    .from(documentVersionTexts)
    .where(plugin === null ? isFileTextOf(versionId) : isPluginTextOf(versionId, plugin));
  return row?.body === '' ? undefined : row?.body;
}
