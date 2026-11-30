import {
  and,
  between,
  eq,
  exists,
  gt,
  gte,
  inArray,
  lt,
  lte,
  notExists,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { PlainCondition, ValueMatch } from '@paperstack/document-rules';
import type { Database } from '../database/database.js';
import {
  documentDateTimeValues,
  documentDateValues,
  documentLinkValues,
  documentNumberValues,
  documents,
  documentSelectValues,
  documentTags,
  documentTextValues,
  documentUserValues,
  documentYesNoValues,
  type FieldType,
} from '../database/schema/index.js';
import { dayStartIn } from '../clock/days.js';

// The SQL that narrows documents by their tags and field values (see the ADR on search words being
// read by the api into plain conditions). It takes plain data that was already checked (ids that
// exist, values of the right kind) and knows nothing of what was sent or of `404`s: the documents
// list's `?tag=` and `?field=` checks and search's words both turn into it.

/** The condition of one kind. */
type Of<Kind extends ValueMatch['kind']> = PlainCondition & Extract<ValueMatch, { kind: Kind }>;

/** Each type's value table. */
const valueTables = {
  text: documentTextValues,
  number: documentNumberValues,
  user: documentUserValues,
  date: documentDateValues,
  date_time: documentDateTimeValues,
  link: documentLinkValues,
  yes_no: documentYesNoValues,
  select: documentSelectValues,
  multi_select: documentSelectValues,
} satisfies Record<FieldType, unknown>;

/** Text made literal for `like`: its wildcards and the escape character escaped. */
const literalLike = (text: string) => text.replace(/[\\%_]/gu, (character) => `\\${character}`);

/** A moment as SQL from milliseconds since 1970, past any year a date can show. */
const atMilliseconds = (milliseconds: number) =>
  sql`to_timestamp(${milliseconds / 1000}::double precision)`;

/** Where a text or link value row is the whole value or contains it. */
function textRow(
  column: typeof documentTextValues.value | typeof documentLinkValues.value,
  { kind, value }: Of<'is' | 'contains'>,
): SQL {
  return kind === 'is'
    ? sql`lower(${column}) = lower(${value})`
    : sql`lower(${column}) like '%' || lower(${literalLike(value)}) || '%'`;
}

/** Where a number value row compares as asked. */
function compareRow({ op, value: number }: Of<'compare'>): SQL {
  const { value } = documentNumberValues;
  const compare = { '=': eq, '<': lt, '>': gt, '<=': lte, '>=': gte }[op];
  return compare(value, number);
}

/** Where a plain date row falls within the days. */
function dateRow({ from, to }: Of<'days'>): SQL {
  const { value } = documentDateValues;
  return (
    and(
      from === undefined ? undefined : gte(value, from),
      to === undefined ? undefined : lt(value, to),
    ) ?? sql`true`
  );
}

/** Where a date and time row falls within the days, each day judged in the IANA zone `timeZone`. */
function momentRow({ from, to }: Of<'days'>, timeZone: string): SQL {
  const { value } = documentDateTimeValues;
  return (
    and(
      from === undefined
        ? undefined
        : sql`${value} >= ${atMilliseconds(dayStartIn(from, timeZone))}`,
      to === undefined ? undefined : sql`${value} < ${atMilliseconds(dayStartIn(to, timeZone))}`,
    ) ?? sql`true`
  );
}

/**
 * The rows holding any of the users or options picked, or, for `all`, one row only when every one
 * is held (each row naming a different one). Options are taken to be the field's own, so the
 * (option, document) index answers without the field.
 */
function picksRows(db: Database['db'], { type, fieldId, kind, ids }: Of<'any' | 'all'>) {
  const users = documentUserValues;
  const options = documentSelectValues;
  const table = type === 'user' ? users : options;
  const where =
    type === 'user'
      ? and(eq(users.fieldId, fieldId), inArray(users.userId, ids))
      : inArray(options.optionId, ids);
  const rows = db
    .select({ found: sql`1` })
    .from(table)
    .where(and(eq(table.documentId, documents.id), where));
  return kind === 'any' ? rows : rows.having(sql`count(*) = ${ids.length}`);
}

/** The value rows of `condition`'s field on a document that match it. */
function matchingRows(db: Database['db'], condition: PlainCondition, timeZone: string) {
  const table = valueTables[condition.type];
  const rows = (where?: SQL) =>
    db
      .select({ found: sql`1` })
      .from(table)
      .where(and(eq(table.fieldId, condition.fieldId), eq(table.documentId, documents.id), where));
  switch (condition.kind) {
    case 'filled':
      return rows();
    case 'is':
    case 'contains':
      return rows(
        textRow(
          condition.type === 'link' ? documentLinkValues.value : documentTextValues.value,
          condition,
        ),
      );
    case 'compare':
      return rows(compareRow(condition));
    case 'between':
      return rows(between(documentNumberValues.value, condition.from, condition.to));
    case 'days':
      return rows(condition.type === 'date' ? dateRow(condition) : momentRow(condition, timeZone));
    case 'yes_no':
      return rows(eq(documentYesNoValues.value, condition.value));
    case 'any':
    case 'all':
      return picksRows(db, condition);
  }
}

/**
 * Where a document meets `condition` on its field's values (`EXISTS` on its type's value table,
 * `NOT EXISTS` with `not`), a date and time's days judged in the IANA zone `timeZone`.
 */
export function conditionSql(db: Database['db'], condition: PlainCondition, timeZone = 'UTC'): SQL {
  const rows = matchingRows(db, condition, timeZone);
  return condition.not ? notExists(rows) : exists(rows);
}

/**
 * Where a document has any of the tags `anyOf`, or any tag at all when it is left out (`EXISTS` on
 * the link table; `NOT EXISTS` with `not`, so a document with no tag counts as not matching). Each
 * id is its own parameter, so the (tag, document) index serves it.
 */
export function tagSql(
  db: Database['db'],
  { anyOf, not = false }: { anyOf?: readonly string[]; not?: boolean },
): SQL {
  const rows = db
    .select({ found: sql`1` })
    .from(documentTags)
    .where(
      and(
        eq(documentTags.documentId, documents.id),
        anyOf === undefined ? undefined : inArray(documentTags.tagId, anyOf),
      ),
    );
  return not ? notExists(rows) : exists(rows);
}

/** Where a document has every one of the tags `allOf`: one {@link tagSql} per tag. */
export function tagsSql(
  db: Database['db'],
  { allOf }: { allOf: readonly string[] },
): SQL | undefined {
  return and(...allOf.map((tagId) => tagSql(db, { anyOf: [tagId] })));
}
