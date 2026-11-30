// PaperStack's own rules for a document's value in one field, so a plugin can check a value exactly
// as the api will before sending it. They are the document rules package's, passed on unchanged;
// the build bundles that private package into this file (ADR 0104), so the types here are written
// out rather than named from it.
import * as documentRules from '@paperstack/document-rules';
import type { z } from 'zod';

/**
 * The field types whose value is one piece of text per document: not a user field's (a list of
 * users), a select or multi-select field's (chosen from its options) or a yes/no field's.
 */
export type TextValueType = 'text' | 'number' | 'date' | 'date_time' | 'link';

/**
 * Each text value type's rule for a value as sent: what the api saves (`null` clears it), or the
 * messages refusing it. For example `valueRules.number.safeParse(' 01234.50 ')` saves `1234.50`.
 */
export const valueRules: Record<TextValueType, z.ZodType<string | null>> = documentRules.valueRules;

/** A yes/no field's value: only `true` or `false`; anything else, `null` and `""` included, is refused. */
export const yesNoRule: z.ZodBoolean = documentRules.yesNoRule;

/**
 * A select field's value: the id of the one option chosen, as text. Whether it is one of the
 * field's options the api checks against its own data afterwards.
 */
export const chosenOptionRule: z.ZodString = documentRules.chosenOptionRule;
