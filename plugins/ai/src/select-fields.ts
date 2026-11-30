// What AI does for fields with options (select and multi-select fields): the options it sends,
// and for a select field the form its value takes in the instructions and the option it keeps of
// an answer (a multi-select field's are in `multi-select-fields.ts`). Only option names go, in the
// field's option order (no ids, colours or counts), inside a budget of 1,000 options per request:
// going in field order, a field whose options would take the count sent past it is left out
// whole, never half-listed, while later fields still go if they fit, and fields without options
// always go. A field with options but none yet is never sent, as no answer could fit it. The
// answer's one name is matched to an existing option as option names are told apart (case
// ignored, spaces squeezed), so "acme corporation" finds "Acme Corporation" but "Acme Corp" never
// does; anything else drops the field, and an option is never made.
import { chosenOptionRule } from '@octabyte-io/paperstack-plugin-sdk';

/** The most options sent in one request, in all. */
const optionsMax = 1_000;

/** An option sent: its id (never sent) and its name as written. */
export interface SentOption {
  readonly id: string;
  readonly name: string;
}

/** A field as the budget counts it: one with options lists them, in its option order. */
interface Counted {
  readonly options?: readonly SentOption[] | undefined;
}

/**
 * Of `fields`, in order, those that go: each without options, and each with options while the
 * count sent stays within {@link optionsMax}; a field with options but none yet never goes.
 */
export function withinOptionBudget<Field extends Counted>(fields: readonly Field[]): Field[] {
  let count = 0;
  return fields.filter(({ options }) => {
    if (options === undefined) return true;
    if (options.length === 0 || count + options.length > optionsMax) return false;
    count += options.length;
    return true;
  });
}

/** The names of `options`, each in quotes, as the instructions list them. */
export const quotedNames = (options: readonly SentOption[]) =>
  options.map(({ name }) => JSON.stringify(name)).join(', ');

/** The form a select field's value takes, as the instructions say it: one of its option names. */
export const selectForm = (options: readonly SentOption[]) =>
  `one of these option names, exactly as written: ${quotedNames(options)}`;

/** An option name as option names are told apart: spaces squeezed, ends trimmed, case ignored. */
export const foldedOptionName = (name: string) => name.replace(/\s+/gu, ' ').trim().toLowerCase();

/** The id of the one option of `options` that `values` names, checked as PaperStack checks it. */
export function chosenOptionOf(
  values: readonly string[],
  options: readonly SentOption[],
): string | undefined {
  if (values.length !== 1) return undefined;
  const [name = ''] = values;
  const found = options.find((option) => foldedOptionName(option.name) === foldedOptionName(name));
  const read = chosenOptionRule.safeParse(found?.id);
  return read.success ? read.data : undefined;
}
