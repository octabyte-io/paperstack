// The field value suggestions of a document as the "AI suggestions" section shows them: joined to
// the organization's fields as they are now, in its field order, each with the field's current
// name and the document's current value in it (none when empty). A suggestion whose field is gone
// is left out, as is one counted as used (the document already held what it suggests). A waiting
// suggestion beside a value typed by hand, or a field emptied again, stays as it is. A select
// or multi-select field's suggestion comes with the field's options as they are now (so a renamed
// option shows its new name). A select suggestion is left out once its option is gone; a
// multi-select one loses only the gone options, is left out once none is left, and while waiting
// is left out too once the document has every option left. Its value, and the document's
// multi-select value now, are answered as JSON lists of option ids. A value AI filled in itself
// is no suggestion, so left out here (the `suggestions` call answers it apart), though it reads the
// same way.
import { isSuggestedType, valueKindOf } from './field-value-kinds.js';
import { holdsAllOptions, remainingOptionsOf } from './multi-select-fields.js';
import { textValueOf } from './api-values.js';
import { formatOptionIds } from './option-ids.js';
import type { ApiField } from './suggested-fields.js';
import type { SuggestionRow } from './suggestion-decisions.js';

/** The document's values, as the api answers them. */
type Values = readonly { readonly fieldId: string; readonly value: unknown }[];

/** A field's options as the section shows them, for one with options; none for other fields. */
export const optionsOf = (
  field: ApiField,
): { options: { id: string; name: string; color: string }[] } | null =>
  'options' in field
    ? { options: field.options.map(({ id, name, color }) => ({ id, name, color })) }
    : null;

/**
 * The value of `row` that `field` can still hold, as shown: a select's option while it is there, a
 * multi-select's options still there; none when nothing is left.
 */
export function stillThere(field: ApiField, value: string): string | undefined {
  if (!('options' in field)) return value;
  const ids = field.options.map(({ id }) => id);
  if (field.type !== 'multi_select') return ids.includes(value) ? value : undefined;
  const remaining = remainingOptionsOf(value, ids);
  return remaining.length === 0 ? undefined : formatOptionIds(remaining);
}

/** The document's value `now` as the section is told it: in AI's text form; null when empty. */
const shownNow = (now: unknown) => textValueOf(now) ?? null;

/**
 * The field value suggestions of `rows`, each with what `shownOf` tells of any suggestion, for a
 * document holding `values`, of the organization's `fields`, as above.
 */
export function fieldSuggestionsOf<Shown extends object>(
  fields: readonly ApiField[],
  rows: readonly SuggestionRow[],
  values: Values,
  shownOf: (row: SuggestionRow) => Shown,
) {
  const fieldRows = rows.filter(
    (row) =>
      row.kind === 'field' &&
      row.state !== 'filled' &&
      row.state !== 'undone' &&
      !(row.state === 'accepted' && row.decidedBy === null),
  );
  if (fieldRows.length === 0) return [];
  const order = new Map(fields.map((field, index) => [field.id, { field, index }]));
  return fieldRows
    .flatMap((row) => {
      const found = row.fieldId === null ? undefined : order.get(row.fieldId);
      const value = found === undefined ? undefined : stillThere(found.field, row.value);
      if (found === undefined || value === undefined) return [];
      const now = values.find(({ fieldId }) => fieldId === found.field.id)?.value;
      if (row.state === 'suggested' && holdsAllOptions(now, value)) return [];
      return [
        {
          index: found.index,
          shown: {
            ...shownOf(row),
            fieldId: found.field.id,
            name: found.field.name,
            type: found.field.type,
            value,
            edited: row.edited,
            now: shownNow(now),
            ...optionsOf(found.field),
          },
        },
      ];
    })
    .toSorted((a, b) => a.index - b.index)
    .map(({ shown }) => shown);
}

/**
 * Whether the document's value `now` in a field of `type` is still `written`, the value AI filled
 * in, as the type's record says (see `field-value-kinds.ts`).
 */
export const holdsWritten = (type: string, written: string, now: unknown): boolean =>
  isSuggestedType(type) ? valueKindOf(type).stillWritten(written, now) : now === written;
