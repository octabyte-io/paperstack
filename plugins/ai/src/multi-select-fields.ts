// What AI does for multi-select fields, beside what it does for every field with options (see
// `select-fields.ts`): the form their value takes in the instructions, the options it keeps of an
// answer, and how a kept value reads later. Each answered name is matched to an existing option on
// its own, as option names are told apart (case ignored, spaces squeezed); unmatched and repeated
// names are dropped and the matched ones kept, and with none left the field is dropped. The value
// is kept as the list of option ids in the field's option order, as JSON text in AI's one value
// column. When read later, a deleted option is left out of it, and every suggested option already
// on the document counts it as used.
import { chosenOptionRule } from '@octabyte-io/paperstack-plugin-sdk';

import { formatOptionIds, optionIdsOf } from './option-ids.js';
import { foldedOptionName, quotedNames, type SentOption } from './select-fields.js';

/** The form a multi-select field's value takes, as the instructions say it. */
export const multiSelectForm = (options: readonly SentOption[]) =>
  `a list of one or more of these option names, each exactly as written: ${quotedNames(options)}`;

/**
 * The value kept of the names `values`, for a multi-select field of `options`: the ids of the
 * options they name, in option order; none when they name none.
 */
export function chosenOptionsOf(
  values: readonly string[],
  options: readonly SentOption[],
): string | undefined {
  const named = new Set(values.map(foldedOptionName));
  const chosen = options
    .filter(({ name }) => named.has(foldedOptionName(name)))
    .flatMap(({ id }) => {
      const read = chosenOptionRule.safeParse(id);
      return read.success ? [read.data] : [];
    });
  return chosen.length === 0 ? undefined : formatOptionIds(chosen);
}

/** Kept multi-select value `value` with only the options of `optionIds` (those still there). */
export const remainingOptionsOf = (value: string, optionIds: readonly string[]) =>
  optionIdsOf(value).filter((id) => optionIds.includes(id));

/** Whether the document's value `now` holds every option of multi-select suggestion `value`. */
export function holdsAllOptions(now: unknown, value: string): boolean {
  const ids = optionIdsOf(value);
  return Array.isArray(now) && ids.length > 0 && ids.every((id) => now.includes(id));
}
