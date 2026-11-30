import { eq, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { documentVersionTexts } from '../database/schema/index.js';

/**
 * The `document_version_texts` row is the file text (source `file`) of the version `versionId` (an
 * id, or a column holding one): the one way a version's file text is picked.
 */
export const isFileTextOf = (versionId: string | SQLWrapper): SQL =>
  sql`(${eq(documentVersionTexts.versionId, versionId)} and ${eq(documentVersionTexts.source, 'file')})`;

/**
 * The `document_version_texts` row is a plugin text (source `plugin`, ADR 0114) of the version
 * `versionId`: any plugin's, or only the one named `plugin` when given. The one way a version's
 * plugin texts are picked.
 */
export const isPluginTextOf = (versionId: string | SQLWrapper, plugin?: string): SQL =>
  plugin === undefined
    ? sql`(${eq(documentVersionTexts.versionId, versionId)} and ${eq(documentVersionTexts.source, 'plugin')})`
    : sql`(${eq(documentVersionTexts.versionId, versionId)} and ${eq(documentVersionTexts.source, 'plugin')} and ${eq(documentVersionTexts.pluginName, plugin)})`;
