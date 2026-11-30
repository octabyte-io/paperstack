import { atMost, oneLine } from './text-length.js';

// Plugin facts (ADR 0107): a fact line's value is what one `read` call answers for its key, the
// call answering an object from line keys to text or null. Each line is judged on its own, so a
// value too long or of the wrong shape fails only that line, never the others or the call. The
// api answers these judgements and the plugin SDK's test environment refuses a failed line with
// the same reasons, so both read one rule.

/** The most characters a fact line's value may have. */
export const factValueMaxLength = 200;

/** A fact line's value: one line of text of at most {@link factValueMaxLength} characters. */
const factValue = atMost(factValueMaxLength).pipe(oneLine);

/** A fact line as judged: its text, null to hide it, or failed, with why. */
export type FactLine =
  { readonly value: string | null } | { readonly failed: true; readonly why: string };

/** A fact line as a manifest lists it, as far as judging goes: its key and the call it names. */
export interface FactLineEntry {
  readonly key: string;
  readonly call: string;
}

/** Judges `value`, answered for one fact line. */
function lineOf(value: unknown): FactLine {
  if (value === undefined) return { failed: true, why: 'The answer has no value for this line.' };
  if (value === null) return { value: null };
  if (typeof value !== 'string') return { failed: true, why: 'Must be text or null.' };
  const text = factValue.safeParse(value);
  return text.success
    ? { value: text.data }
    : { failed: true, why: text.error.issues[0]?.message ?? 'Must be one line of text.' };
}

/**
 * The fact lines among `lines` that call `call` names, each judged from the call's `answer`: its
 * text, or null to hide it; failed when the answer isn't an object, or the line's value is missing,
 * neither text nor null, over 200 characters, or not one line. Undefined when no line names the
 * call.
 */
export function factLinesOf(
  lines: readonly FactLineEntry[],
  call: string,
  answer: unknown,
): Record<string, FactLine> | undefined {
  const named = lines.filter((line) => line.call === call);
  if (named.length === 0) return undefined;
  const isObject = typeof answer === 'object' && answer !== null && !Array.isArray(answer);
  const values = isObject ? (answer as Record<string, unknown>) : {};
  return Object.fromEntries(
    named.map(({ key }): [string, FactLine] => [
      key,
      isObject
        ? lineOf(Object.hasOwn(values, key) ? values[key] : undefined)
        : {
            failed: true,
            why: 'The call’s answer must be an object from line keys to text or null.',
          },
    ]),
  );
}
