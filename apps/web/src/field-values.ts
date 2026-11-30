import { linkRule } from '@paperstack/link-rule';
import type { Client } from 'openapi-fetch';
import type { SaveOutcome } from './document-edit';
import type { Document } from './document-list';
import type { Field, OptionField } from './field-list';
import { Problem, refusedTexts, serverTroubleText, troubleText } from './form-problem';
import { createApiClient } from './lib/api/client';
import type { components, paths } from './lib/api/schema.gen';
import { showMoment } from './date-time-value';
import { showDay } from './date-value';
import { readNumber, showNumber } from './number-value';

/** What a box's text gives: the value to save (`null` clears the field), or why it can't be saved. */
type ReadValue = { value: string | null } | { problem: string };

/**
 * How one field type's value is typed and shown: `read` turns what was typed into the value the
 * api takes, `show` turns a saved value into what the panel (and the box, when it opens) shows,
 * `inputMode` picks the phone keyboard, `hintsShown` says whether the box hints how a good value
 * will show, `checkedWhileTyping` whether the box says what is wrong on each change (not only once
 * a save is tried), and `digitsAligned` whether its digits take even widths (so amounts line up).
 * Each type plugs in its own.
 */
interface ValueKind {
  read: (typed: string) => ReadValue;
  show: (value: string) => string;
  inputMode: 'text' | 'decimal' | 'url';
  hintsShown: boolean;
  checkedWhileTyping: boolean;
  digitsAligned: boolean;
}

/** The longest text value the api keeps, in characters. */
const textValueMaxLength = 255;

/** Text on one line, as the api holds it: no control characters and no line or paragraph separators. */
const lineBreak = /[\p{Cc}\u2028\u2029]/u;

/** Spaces at either end, but never a line break: one there is refused, not trimmed away. */
const endSpaces = /^[^\S\p{Cc}\u2028\u2029]+|[^\S\p{Cc}\u2028\u2029]+$/gu;

/**
 * A text value: spaces trimmed at both ends, empty clears, else one line of up to 255 characters
 * (counted as the api counts them), with the api's own messages.
 */
function readText(typed: string): ReadValue {
  const value = typed.replace(endSpaces, '');
  if (value === '') return { value: null };
  if (lineBreak.test(value)) return { problem: 'Must be one line of text.' };
  if (Array.from(value).length > textValueMaxLength) {
    return { problem: `Must be at most ${String(textValueMaxLength)} characters.` };
  }
  return { value };
}

const asIs = (value: string) => value;

/**
 * A link value by the shared link rule the api judges with: empty once trimmed clears, else the
 * full address to save (`acme.com` gives `https://acme.com`), with the rule's own messages.
 */
function readLink(typed: string): ReadValue {
  if (typed.trim() === '') return { value: null };
  const read = linkRule.safeParse(typed);
  return read.success
    ? { value: read.data }
    : { problem: read.error.issues[0]?.message ?? 'Is not valid.' };
}

/**
 * A field whose value is typed as text in a box. A user field's value is a list of users, picked
 * rather than typed, a yes/no field is answered on a switch, and a select or multi-select field's
 * value is chosen from its options.
 */
export type TypedField = Exclude<Field, { type: 'user' | 'yes_no' } | OptionField>;

/**
 * A typed field whose value is typed in a box: text, number or link. A date, or date and time,
 * field's value is picked in the calendar instead.
 */
export type BoxField = Exclude<TypedField, { type: 'date' | 'date_time' }>;

/** A yes/no field: answered Yes or No on a switch, or not set. */
type YesNoField = Extract<Field, { type: 'yes_no' }>;

/** A user field: its value is a list of users. */
export type UserField = Extract<Field, { type: 'user' }>;

/** A user a user field's value holds. */
export type ValueUser = components['schemas']['UserRef'];

/** A select field: its value is the id of the one option chosen from a menu. */
export type SelectField = Extract<Field, { type: 'select' }>;

/** A multi-select field: its value is the ids of the options ticked in a menu. */
export type MultiSelectField = Extract<Field, { type: 'multi_select' }>;

const valueKinds: Record<BoxField['type'], ValueKind> = {
  text: {
    read: readText,
    show: asIs,
    inputMode: 'text',
    hintsShown: false,
    checkedWhileTyping: false,
    digitsAligned: false,
  },
  number: {
    read: readNumber,
    show: showNumber,
    inputMode: 'decimal',
    hintsShown: true,
    checkedWhileTyping: false,
    digitsAligned: true,
  },
  link: {
    read: readLink,
    show: asIs,
    inputMode: 'url',
    hintsShown: false,
    checkedWhileTyping: true,
    digitsAligned: false,
  },
};

/** How a picked value shows: a date in full, a date and time on the viewer's clock. */
const pickedShows = { date: showDay, date_time: showMoment };

/** What `typed` in the box of `field` gives: the value to save, `null` to clear, or the problem. */
export const readValue = (field: BoxField, typed: string): ReadValue =>
  valueKinds[field.type].read(typed);

/**
 * What the box of `field` says is wrong with `typed` while it is being typed: a link's problem at
 * once, any other type's only while one is already shown (`problemShown`, after a save was
 * tried), so it goes away once fixed.
 */
export function typingProblem(
  field: BoxField,
  typed: string,
  problemShown: boolean,
): string | undefined {
  if (!problemShown && !valueKinds[field.type].checkedWhileTyping) return undefined;
  const read = readValue(field, typed);
  return 'problem' in read ? read.problem : undefined;
}

/** How the panel shows `value` of `field`; the box opens with the same text. */
export const showValue = (field: TypedField, value: string): string =>
  field.type === 'date' || field.type === 'date_time'
    ? pickedShows[field.type](value)
    : valueKinds[field.type].show(value);

/** How a good value typed in the box of `field` will show ("Shows as 1,234.50"), when it hints so. */
export function valueHint(field: BoxField, typed: string): string | undefined {
  const kind = valueKinds[field.type];
  if (!kind.hintsShown) return undefined;
  const read = kind.read(typed);
  return 'value' in read && read.value !== null ? `Shows as ${kind.show(read.value)}` : undefined;
}

/** The phone keyboard the box of `field` asks for. */
export const valueInputMode = (field: BoxField) => valueKinds[field.type].inputMode;

/** Whether the value of `field` shows its digits at even widths, so amounts line up. */
export const valueDigitsAligned = (field: BoxField) => valueKinds[field.type].digitsAligned;

/** One line of the Fields card for a typed field: the field and its value, if it has one. */
export interface TypedLine {
  kind: 'typed';
  field: TypedField;
  value: string | undefined;
}

/** One line of the Fields card for a user field: the field and its users, if it has any. */
export interface UserLine {
  kind: 'user';
  field: UserField;
  value: ValueUser[] | undefined;
}

/** One line of the Fields card for a select field: the field and its option's id, if one is chosen. */
export interface SelectLine {
  kind: 'select';
  field: SelectField;
  value: string | undefined;
}

/**
 * One line of the Fields card for a multi-select field: the field and its chosen options' ids, if
 * any are chosen.
 */
export interface MultiSelectLine {
  kind: 'multiSelect';
  field: MultiSelectField;
  value: string[] | undefined;
}

/** One yes/no line of the Fields card: the field and its answer, `undefined` when not set. */
export interface YesNoLine {
  kind: 'yesNo';
  field: YesNoField;
  value: boolean | undefined;
}

/** How a yes/no answer reads: "Yes" or "No". */
export const showYesNo = (value: boolean) => (value ? 'Yes' : 'No');

/** The parts of a yes/no field's switch, in order, with the answer each gives (`null`: not set). */
export const yesNoParts = [
  { value: null, label: 'Not set' },
  { value: true, label: showYesNo(true) },
  { value: false, label: showYesNo(false) },
] as const;

/** One line of the Fields card: a field and its value on the document, if it has one. */
export type FieldLine = TypedLine | UserLine | SelectLine | MultiSelectLine | YesNoLine;

/** A value as the api answers it. */
type AnyValue = Document['values'][number]['value'];

/** Whether `value` is a list of ids, as a multi-select field's value is. */
const isIdList = (value: AnyValue | undefined): value is string[] =>
  Array.isArray(value) && value.every((each) => typeof each === 'string');

/** The line of `field`, given its value on the document as the api answers it (if any). */
function lineOf(field: Field, value: AnyValue | undefined): FieldLine {
  if (field.type === 'user') {
    return {
      kind: 'user',
      field,
      value: Array.isArray(value) && !isIdList(value) ? value : undefined,
    };
  }
  if (field.type === 'multi_select') {
    return {
      kind: 'multiSelect',
      field,
      value: isIdList(value) && value.length > 0 ? value : undefined,
    };
  }
  if (field.type === 'yes_no') {
    return { kind: 'yesNo', field, value: typeof value === 'boolean' ? value : undefined };
  }
  const text = typeof value === 'string' ? value : undefined;
  if (field.type === 'select') return { kind: 'select', field, value: text };
  return { kind: 'typed', field, value: text };
}

/** The option chosen as `value` of select field `field`, if it is still one of its options. */
export const chosenOption = (field: SelectField, value: string | undefined) =>
  field.options.find((option) => option.id === value);

/**
 * The options of multi-select field `field` chosen in `value`, in the field's order (never the
 * order they were ticked); ids no longer among its options are left out.
 */
export const chosenOptions = (field: MultiSelectField, value: readonly string[] = []) =>
  field.options.filter((option) => value.includes(option.id));

/** Most options a select menu lists without a search box. */
const optionsWithoutSearch = 10;

/** Whether the menu of `field` has a search box: once it has more than 10 options. */
export const optionsSearched = (field: OptionField) => field.options.length > optionsWithoutSearch;

/** The options of `field` whose name holds `query`, ignoring case, in the field's order. */
export function optionsFound(field: OptionField, query: string): OptionField['options'] {
  const wanted = query.trim().toLowerCase();
  return field.options.filter((option) => option.name.toLowerCase().includes(wanted));
}

/**
 * The lines of the Fields card: the organization's `fields` in order joined with the document's
 * `values` (a value for a field missing from the list is left out). Someone who may edit
 * (`canEdit`) sees every field; anyone else only the filled ones, a yes/no "No" included.
 */
export function fieldLines(
  fields: readonly Field[],
  values: readonly Document['values'][number][],
  canEdit: boolean,
): FieldLine[] {
  return fields
    .map((field) => lineOf(field, values.find((value) => value.fieldId === field.id)?.value))
    .filter((line) => canEdit || line.value !== undefined);
}

/** What the card says when the field list didn't answer, or refused with `body` (see `troubleText`). */
const fieldsUnlistedText = (body?: unknown) => `Fields couldn't be listed. ${troubleText(body)}`;

/**
 * Lists the organization's fields in its order (`GET /api/v1/fields`), or what the card says when
 * the list didn't answer (the flood limit's wait when it refused).
 */
export async function listFields(
  client: Client<paths> = createApiClient(),
): Promise<Field[] | { failed: string }> {
  try {
    const { data, error } = await client.GET('/api/v1/fields');
    return data?.items ?? { failed: fieldsUnlistedText(error) };
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return { failed: fieldsUnlistedText() };
  }
}

/** What the card says when a save finds the field was deleted meanwhile. */
export const fieldGoneText = 'This field was deleted';

/** What the card says when a save finds the option chosen was removed meanwhile. */
export const optionGoneText = 'This option was removed';

/**
 * How saving a value ended: as {@link SaveOutcome}, or the field was deleted meanwhile, or the
 * option chosen was removed from it.
 */
export type ValueOutcome = SaveOutcome | { kind: 'fieldGone' } | { kind: 'optionGone' };

/** Why a value wasn't saved, by the api's problem code. */
const refusals = new Map<string, string>([
  ...refusedTexts,
  ['document_not_found', "This document isn't available. It may have been deleted."],
  ['user_not_found', "That user isn't in this organization."],
]);

/** The answer to one value call, as openapi-fetch gives it. */
type ValueAnswer = Promise<{ data?: Document; error?: unknown }>;

/**
 * How value call `sent` on `field` ended; a failure says the field wasn't `done` ("saved" or
 * "cleared"), and why; a user deactivated meanwhile is named as the api names them.
 */
async function valueOutcome(
  field: Field,
  done: string,
  sent: () => ValueAnswer,
): Promise<ValueOutcome> {
  const failed = (why: string): ValueOutcome => ({
    kind: 'failed',
    message: `'${field.name}' wasn't ${done}. ${why}`,
  });
  try {
    const { data, error } = await sent();
    if (data) return { kind: 'saved', document: data };
    const problem = Problem.safeParse(error).data;
    if (problem?.code === 'field_not_found') return { kind: 'fieldGone' };
    if (problem?.code === 'user_deactivated') return { kind: 'failed', message: problem.detail };
    if (problem?.code === 'option_not_found') return { kind: 'optionGone' };
    const why = problem?.errors?.[0]?.message ?? refusals.get(problem?.code ?? '');
    return failed(why ?? troubleText(error));
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return failed(serverTroubleText);
  }
}

/**
 * Sets `value` of `field` on document `id` with one `PUT` (a user field's value is its users' ids,
 * in order), or clears it with one `DELETE` when `null` (`/api/v1/documents/:id/fields/:fieldId`;
 * for a multi-select field, every option). Either answers the whole document, so values a colleague
 * filled in show too. A failure says which field wasn't saved or cleared, and why.
 */
export function saveValue(
  id: string,
  field: Field,
  value: string | boolean | readonly string[] | null,
  client: Client<paths> = createApiClient(),
): Promise<ValueOutcome> {
  const params = { params: { path: { id, fieldId: field.id } } };
  return valueOutcome(field, value === null ? 'cleared' : 'saved', () =>
    value === null
      ? client.DELETE('/api/v1/documents/{id}/fields/{fieldId}', params)
      : client.PUT('/api/v1/documents/{id}/fields/{fieldId}', {
          ...params,
          body: { value: typeof value === 'object' ? [...value] : value },
        }),
  );
}

/**
 * Adds (`chosen`) or removes one option of multi-select field `field` on document `id` with one
 * per-option `PUT` or `DELETE` (`/api/v1/documents/:id/fields/:fieldId/options/:optionId`), so a
 * colleague's options ticked at the same time stay. Answers as {@link saveValue}.
 */
export function saveOption(
  id: string,
  field: Field,
  optionId: string,
  chosen: boolean,
  client: Client<paths> = createApiClient(),
): Promise<ValueOutcome> {
  const path = '/api/v1/documents/{id}/fields/{fieldId}/options/{optionId}';
  const params = { params: { path: { id, fieldId: field.id, optionId } } };
  return valueOutcome(field, 'saved', () =>
    chosen ? client.PUT(path, params) : client.DELETE(path, params),
  );
}

/** The note after a value is cleared, beside its Undo. */
export const clearedNote = (field: Field) => `Cleared '${field.name}'`;

/** The note after a value is set straight from a pick (a day in the calendar, or a day and time saved), beside its Undo. */
export const pickedNote = (field: TypedField, value: string) =>
  `Set '${field.name}' to ${showValue(field, value)}`;
