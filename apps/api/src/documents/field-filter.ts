import {
  type FieldCondition,
  type FilterField,
  matchOn,
  type Named,
} from '@paperstack/document-rules';
import { and, eq, inArray, type SQL } from 'drizzle-orm';
import type { FieldError } from '../api-pattern/problem.js';
import { requireAll } from '../api-pattern/require-all.js';
import { validationFailed } from '../api-pattern/validation.js';
import type { Database } from '../database/database.js';
import { fieldOptions, fields, memberships } from '../database/schema/index.js';
import { fieldsNotFound, isFieldId } from '../fields/field-not-found.js';
import { isOptionId, optionsNotFound } from '../fields/option-not-found.js';
import { isUserId, usersNotFound } from '../fields/user-values.js';
import { conditionSql } from './filter-sql.js';

// The documents list's field filter (see the ADR on a field filter being one repeated parameter per
// condition): `?field=<fieldId>:<condition>:<value>`. The shared document rules read what was sent
// (the grammar, and each value by its field's type) into plain data; this file checks the fields,
// users and options named exist, and `filter-sql.ts` turns each condition into one `EXISTS` on the
// field type's value table.

/**
 * Checks that every option named is one of the field it was named on (which is the organization's);
 * any that isn't (malformed, unknown, removed, another field's or organization's) is thrown as
 * `404 option_not_found` listing every one in the order sent.
 */
async function requireOptions(db: Database['db'], named: Named['options']): Promise<void> {
  const wellFormed = named.filter(({ optionId }) => isOptionId(optionId));
  const found =
    wellFormed.length === 0
      ? []
      : await db
          .select({ id: fieldOptions.id, fieldId: fieldOptions.fieldId })
          .from(fieldOptions)
          .where(
            inArray(
              fieldOptions.id,
              wellFormed.map(({ optionId }) => optionId),
            ),
          );
  const ofField = new Set(found.map(({ id, fieldId }) => `${fieldId}/${id}`));
  const missing = named
    .filter(({ fieldId, optionId }) => !ofField.has(`${fieldId}/${optionId}`))
    .map(({ optionId }) => optionId);
  if (missing.length > 0) throw optionsNotFound([...new Set(missing)]);
}

/**
 * Where a document meets every one of `conditions` on the organization's fields, filtered by the
 * user `callerId` (whom `me` names), a date and time's days judged in the IANA zone `timeZone`, or
 * `undefined` when there are none. Field ids that are
 * malformed, unknown or another organization's answer `404 field_not_found` listing them; users
 * with no membership in the organization (malformed, unknown, only invited or another
 * organization's; deactivated ones count) `404 user_not_found` listing them; options not of the
 * field they are named on `404 option_not_found` listing them; then any condition its
 * field's type doesn't take (a condition not offered, a wrong kind of value, reversed ends, a field
 * named twice, a missing value, a user or option named twice) answers `400 validation_failed` on `field`,
 * each message naming the field.
 */
export async function fieldFilter(
  db: Database['db'],
  organizationId: string,
  callerId: string,
  conditions: readonly FieldCondition[],
  timeZone = 'UTC',
): Promise<SQL | undefined> {
  if (conditions.length === 0) return undefined;
  let found: FilterField[] = [];
  await requireAll(
    [...new Set(conditions.map(({ fieldId }) => fieldId))],
    isFieldId,
    async (wellFormed) =>
      (found = await db
        .select({
          id: fields.id,
          name: fields.name,
          type: fields.type,
          allowMultiple: fields.allowMultiple,
        })
        .from(fields)
        .where(and(eq(fields.organizationId, organizationId), inArray(fields.id, wellFormed)))),
    fieldsNotFound,
  );
  const byId = new Map(found.map((field) => [field.id, field]));
  const seen = new Set<string>();
  const errors: FieldError[] = [];
  const named: Named = { me: callerId, users: [], options: [] };
  const plain = conditions.flatMap((condition) => {
    const field = byId.get(condition.fieldId);
    if (!field) return [];
    const where = seen.has(field.id)
      ? 'Is in the filter twice; use "between" for a range.'
      : matchOn(field, condition, named);
    seen.add(field.id);
    if (typeof where !== 'string') return [where];
    errors.push({ field: 'field', message: `${field.name}: ${where}` });
    return [];
  });
  await requireAll(
    [...new Set(named.users)],
    isUserId,
    (wellFormed) =>
      db
        .select({ id: memberships.userId })
        .from(memberships)
        .where(
          and(
            eq(memberships.organizationId, organizationId),
            inArray(memberships.userId, wellFormed),
          ),
        ),
    usersNotFound,
  );
  await requireOptions(db, named.options);
  if (errors.length > 0) throw validationFailed(errors);
  return and(...plain.map((condition) => conditionSql(db, condition, timeZone)));
}
