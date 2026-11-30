// What a document's value in one field must match, as plain, checked data: the documents list's
// field filter and search's field words both read into it, and the api's SQL (or the plugin SDK's
// test environment) judges documents by it.
import type { FieldType } from '@paperstack/search-words';

/**
 * What a field's value must match, with the field's type (as plain, checked data): `filled`, any
 * value at all; `is` or `contains` a text or link, case ignored, accents kept; `compare` (`<=`
 * and `>=` keeping the value) or `between` a number, keeping both ends, numbers as text; `days`, a plain date or a date and time's
 * day from the start of day `from` up to, not including, the start of day `to`, either left out for
 * no bound; `yes_no`, an answer, "No" being one; `any` or `all` of the users or options `ids`.
 */
export type ValueMatch =
  | { type: FieldType; kind: 'filled' }
  | { type: 'text' | 'link'; kind: 'is' | 'contains'; value: string }
  | { type: 'number'; kind: 'compare'; op: '=' | '<' | '>' | '<=' | '>='; value: string }
  | { type: 'number'; kind: 'between'; from: string; to: string }
  | { type: 'date' | 'date_time'; kind: 'days'; from?: string; to?: string }
  | { type: 'yes_no'; kind: 'yes_no'; value: boolean }
  | { type: 'user' | 'select' | 'multi_select'; kind: 'any' | 'all'; ids: readonly string[] };

/**
 * One condition on the values of the field `fieldId`. `not` turns it around, so a document with no
 * value counts as not matching, and `filled` with `not` is a field with no value.
 */
export type PlainCondition = { fieldId: string; not?: boolean } & ValueMatch;
