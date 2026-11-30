// A field value between AI's text and the api's own form, the same on the server and in the
// section: AI keeps every value as text, a yes/no as `true` or `false` and a multi-select's option
// ids as JSON (see `option-ids.ts`), while the api takes and answers a yes/no as a boolean and a
// multi-select as a list.
import { formatOptionIds } from './option-ids.js';

/** The only texts a yes/no value is kept as. */
const yesNoTexts = new Map([
  ['true', true],
  ['false', false],
]);

/**
 * Value `text` of a field of `type` in the api's own form: a yes/no's `true` or `false` as a
 * boolean (any other text as it is, for the yes/no rule to refuse); else as it is.
 */
export const apiValueOf = (type: string, text: string): string | boolean =>
  type === 'yes_no' ? (yesNoTexts.get(text) ?? text) : text;

/**
 * A value as the api answers it, as AI keeps it: a yes/no as `true` or `false`, a multi-select's
 * option ids as JSON, text as it is; none for anything else.
 */
export function textValueOf(value: unknown): string | undefined {
  if (typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return formatOptionIds(value.filter((id) => typeof id === 'string'));
  return typeof value === 'string' ? value : undefined;
}
