// The documents list's field filter, as the real api reads it: `?field=<fieldId>:<condition>:<value>`
// repeated, read by PaperStack's own document rules, the fields, users and options named checked
// to exist in the world, and each condition judged on a document's values.
import {
  type FilterField,
  FilterConditions,
  filterConditionsMax,
  matchOn,
  type Named,
  type PlainCondition,
} from '@paperstack/document-rules';
import { filterPartsMax } from '@paperstack/limits';

import { Refusal, validationFailed } from './refusal.js';
import { meetsCondition } from './value-matching.js';
import { isId, type StoredDocument, type World } from './world.js';

/** `404` with `refusal` listing every one of `ids` that is malformed or that `has` doesn't find. */
function requireAll(
  ids: readonly string[],
  has: (id: string) => boolean,
  refusal: (missing: string[]) => Refusal,
): void {
  const missing = ids.filter((id) => !isId(id) || !has(id));
  if (missing.length > 0) throw refusal(missing);
}

/** The conditions `sent` reads as, or `400 validation_failed` on `field` for too many or bad ones. */
function conditionsOf(sent: readonly string[], tagCount: number) {
  const read = FilterConditions.safeParse(sent);
  const tooMany =
    sent.length > filterConditionsMax
      ? `Send at most ${String(filterConditionsMax)} field conditions.`
      : tagCount + sent.length > filterPartsMax
        ? `Send at most ${String(filterPartsMax)} tags and field conditions together.`
        : undefined;
  const messages = [
    ...(read.success ? [] : read.error.issues.map((issue) => issue.message)),
    ...(tooMany === undefined ? [] : [tooMany]),
  ];
  if (!read.success || messages.length > 0) {
    throw validationFailed(messages.map((message) => ({ field: 'field', message })));
  }
  return read.data;
}

/**
 * Whether a document meets every `field` condition `sent` (with `tagCount` tags beside them),
 * `me` naming `callerId` and days judged in `timeZone`; nothing when none were sent. Fields,
 * users and options that don't exist answer `404` listing them, then a condition its field's
 * type doesn't take `400 validation_failed` on `field`, as the real api answers them.
 */
export function fieldFilter(
  world: World,
  sent: readonly string[],
  tagCount: number,
  callerId: string,
  timeZone: string,
): ((document: StoredDocument) => boolean) | undefined {
  if (sent.length === 0) return undefined;
  const conditions = conditionsOf(sent, tagCount);
  requireAll(
    [...new Set(conditions.map(({ fieldId }) => fieldId))],
    (id) => world.fieldById(id) !== undefined,
    (fieldIds) =>
      new Refusal('field_not_found', 'Some of these fields do not exist or you cannot see them.', {
        fieldIds,
      }),
  );
  const seen = new Set<string>();
  const errors: { field: string; message: string }[] = [];
  const named: Named = { me: callerId, users: [], options: [] };
  const plain = conditions.flatMap((condition): PlainCondition[] => {
    const field = world.fieldById(condition.fieldId);
    if (!field) return [];
    const filterField: FilterField = field;
    const where = seen.has(field.id)
      ? 'Is in the filter twice; use "between" for a range.'
      : matchOn(filterField, condition, named);
    seen.add(field.id);
    if (typeof where !== 'string') return [where];
    errors.push({ field: 'field', message: `${field.name}: ${where}` });
    return [];
  });
  requireAll(
    [...new Set(named.users)],
    (id) => world.people.has(id),
    (userIds) =>
      new Refusal('user_not_found', 'Some of these users do not exist or you cannot see them.', {
        userIds,
      }),
  );
  const missingOptions = named.options
    .filter(
      ({ fieldId, optionId }) =>
        !world.fieldById(fieldId)?.options.some((option) => option.id === optionId),
    )
    .map(({ optionId }) => optionId);
  if (missingOptions.length > 0) {
    throw new Refusal('option_not_found', 'Some of these options do not exist in their fields.', {
      optionIds: [...new Set(missingOptions)],
    });
  }
  if (errors.length > 0) throw validationFailed(errors);
  return (document) => plain.every((condition) => meetsCondition(document, condition, timeZone));
}
