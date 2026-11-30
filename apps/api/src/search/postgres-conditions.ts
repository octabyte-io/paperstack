import { and, exists, inArray, not, notExists, or, type SQL, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { documents, documentVersions } from '../database/schema/index.js';
import { onlyCurrentVersion } from '../documents/current-version.js';
import { conditionSql, tagSql } from '../documents/filter-sql.js';
import type { SearchCondition } from '@paperstack/document-rules';

/**
 * Where a document meets a search's `condition`: tags with the documents list's filter SQL, file
 * types on the current version, the uploader and the uploaded date on the document, a field's
 * value with the list's field filter SQL (a date and time's days judged in the condition's zone).
 */
export function searchConditionSql(db: Database['db'], condition: SearchCondition): SQL {
  switch (condition.on) {
    case 'tags':
      return tagSql(db, {
        anyOf: condition.kind === 'any' ? condition.ids : undefined,
        not: condition.not,
      });
    case 'file_types':
      return fileTypeSql(db, condition.mimeTypes, condition.not);
    case 'uploaded_by': {
      const uploaded = inArray(documents.createdBy, [...condition.ids]);
      return condition.not ? not(uploaded) : uploaded;
    }
    case 'field':
      return conditionSql(
        db,
        { fieldId: condition.fieldId, not: condition.not, ...condition.match },
        condition.timeZone,
      );
    case 'uploaded': {
      const { from, to } = condition;
      const within =
        and(
          from === null ? undefined : sql`${documents.createdAt} >= ${from}::timestamptz`,
          to === null ? undefined : sql`${documents.createdAt} < ${to}::timestamptz`,
        ) ?? sql`true`;
      return condition.not ? not(within) : within;
    }
  }
}

/**
 * Where a document's current version (its highest version number) has any of the stored types
 * `mimeTypes`, one ending in `/*` standing for every type starting with what comes before the `*`;
 * with `not`, none of them.
 */
function fileTypeSql(db: Database['db'], mimeTypes: readonly string[], negated: boolean): SQL {
  const current = onlyCurrentVersion(
    db.select({ mimeType: documentVersions.mimeType }).from(documentVersions).$dynamic(),
  ).as('current_type');
  const exact = mimeTypes.filter((type) => !type.endsWith('/*'));
  const starts = mimeTypes.filter((type) => type.endsWith('/*')).map((type) => type.slice(0, -1));
  const rows = db
    .select({ found: sql`1` })
    .from(current)
    .where(
      or(
        exact.length === 0 ? undefined : inArray(current.mimeType, exact),
        ...starts.map((start) => sql`starts_with(${current.mimeType}, ${start})`),
      ),
    );
  return negated ? notExists(rows) : exists(rows);
}
