import { z } from 'zod';
import { Problem, troubleText } from './form-problem';
import type { Client } from 'openapi-fetch';
import { createApiClient } from '@/lib/api/client';
import type { components, paths } from '@/lib/api/schema.gen';
import { documentsCount, tidyName } from './named-items';
import { tagColorNames } from './tag-colors';

/** A field as `GET /api/v1/fields` lists it, with how many documents in use have a value for it. */
export type Field = components['schemas']['Field'];

/** Every field of the organization, in its order. */
export type FieldList = components['schemas']['FieldList'];

/** A type a field can have now. */
export type FieldType = Field['type'];

/** A select or multi-select field: one that lists options to choose from. */
export type OptionField = Extract<Field, { options: unknown }>;

/** One of a select or multi-select field's options, with how many documents have it chosen. */
export type FieldOption = OptionField['options'][number];

/** True when `field` lists options to choose from (a select or multi-select field). */
export const hasOptions = (field: Field): field is OptionField => 'options' in field;

/** Most fields one organization may have, as the api holds it. */
const fieldsMax = 100;

/** Every type the type switch lists, in order. */
export const fieldTypeChoices = [
  { type: 'text', label: 'Text' },
  { type: 'number', label: 'Number' },
  { type: 'user', label: 'User' },
  { type: 'select', label: 'Select' },
  { type: 'multi_select', label: 'Multi-select' },
  { type: 'date', label: 'Date' },
  { type: 'date_time', label: 'Date and time' },
  { type: 'yes_no', label: 'Yes/no' },
  { type: 'link', label: 'Link' },
] as const satisfies readonly { type: FieldType; label: string }[];

/** The types whose fields carry something more than a name and a type. */
const richFieldTypes = ['user', 'select', 'multi_select'] as const;

/** The types whose fields have nothing more to them than a name and a type. */
const plainFieldTypes = fieldTypeChoices
  .map((choice) => choice.type)
  .filter(
    (type): type is Exclude<typeof type, (typeof richFieldTypes)[number]> =>
      !(richFieldTypes as readonly string[]).includes(type),
  );

/** A field type's name as people read it: "Text", "Number". */
export function fieldTypeLabel(type: FieldType): string {
  return fieldTypeChoices.find((choice) => choice.type === type)?.label ?? type;
}

/** A field's type as its row reads it: "Text", "Number", "User", or "User · many" for several users. */
export function fieldKindLabel(field: Pick<Field, 'type'> & { allowMultiple?: boolean }): string {
  return field.type === 'user' && field.allowMultiple ? 'User · many' : fieldTypeLabel(field.type);
}

/** The name the new-field row's preview shows: as it will be saved, or a stand-in while blank. */
export function fieldPreviewName(typed: string): string {
  return tidyName(typed) || 'Field name';
}

/** Why "New field" is off with `count` fields (the organization is at the cap), or `undefined`. */
export function newFieldOffNote(count: number): string | undefined {
  return count >= fieldsMax
    ? `Your organization has the most fields allowed (${String(fieldsMax)}). Delete one to add another.`
    : undefined;
}

const fieldAnswerBase = { id: z.string(), name: z.string(), documentCount: z.number() };

/** A {@link Field} as the api answers it, to check an answer really is one. */
const FieldAnswer = z.discriminatedUnion('type', [
  z.object({ ...fieldAnswerBase, type: z.enum(plainFieldTypes) }),
  z.object({ ...fieldAnswerBase, type: z.literal('user'), allowMultiple: z.boolean() }),
  ...(['select', 'multi_select'] as const).map((type) =>
    z.object({
      ...fieldAnswerBase,
      type: z.literal(type),
      options: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          color: z.enum(tagColorNames),
          documentCount: z.number(),
        }),
      ),
    }),
  ),
]) satisfies z.ZodType<Field>;

/** What came of saving a field: the field as saved, or why not, worded to show in its row. */
export type SaveFieldOutcome = { kind: 'saved'; field: Field } | { kind: 'refused'; note: string };

/** The problems the row says in the api's own words. */
const sayAsIs = new Set([
  'field_name_taken',
  'too_many_fields',
  'field_not_found',
  'not_allowed',
  'field_has_multiple_people',
]);

/**
 * Turns the answer to creating or changing a field (`POST /api/v1/fields` or `PATCH
 * /api/v1/fields/:id`: its status and body; status 0 when
 * the api didn't answer) into what the editing row does next.
 */
export function saveFieldOutcome(status: number, body: unknown): SaveFieldOutcome {
  const saved = FieldAnswer.safeParse(body);
  if ((status === 200 || status === 201) && saved.success) {
    return { kind: 'saved', field: saved.data };
  }
  const problem = Problem.safeParse(body).data;
  if (problem?.code === 'validation_failed') {
    return { kind: 'refused', note: problem.errors?.[0]?.message ?? problem.detail };
  }
  if (problem && sayAsIs.has(problem.code)) return { kind: 'refused', note: problem.detail };
  return { kind: 'refused', note: troubleText(body) };
}

/**
 * Creates a field named `name` (tidied as the api saves it) of `type` with `POST /api/v1/fields`,
 * and says what came of it as {@link saveFieldOutcome} does. A user field also sends
 * `allowMultiple`; no other type does.
 */
export async function createField(
  name: string,
  type: FieldType,
  allowMultiple = false,
  client = createApiClient(),
): Promise<SaveFieldOutcome> {
  try {
    const { data, error, response } = await client.POST('/api/v1/fields', {
      body: { name: tidyName(name), type, ...(type === 'user' ? { allowMultiple } : {}) },
    });
    return saveFieldOutcome(response.status, data ?? error);
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return saveFieldOutcome(0, undefined);
  }
}

/** The field list after `field` was created: at the end, where the api put it. */
export function withCreatedField(shown: Field[], field: Field): Field[] {
  return [...shown.filter((item) => item.id !== field.id), field];
}

/**
 * Changes field `id` with `PATCH /api/v1/fields/:id`, sending only what changes, and says what came
 * of it as {@link saveFieldOutcome} does.
 */
async function changeField(
  id: string,
  change: { name: string } | { before: string | null } | { allowMultiple: boolean },
  client: Client<paths>,
): Promise<SaveFieldOutcome> {
  try {
    const { data, error, response } = await client.PATCH('/api/v1/fields/{id}', {
      params: { path: { id } },
      body: change,
    });
    return saveFieldOutcome(response.status, data ?? error);
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return saveFieldOutcome(0, undefined);
  }
}

/** Renames field `id` to `name`, tidied as the api saves it. */
export function renameField(
  id: string,
  name: string,
  client = createApiClient(),
): Promise<SaveFieldOutcome> {
  return changeField(id, { name: tidyName(name) }, client);
}

/** Moves field `id` to sit directly above field `before`, or to the end when `null`. */
export function moveField(
  id: string,
  before: string | null,
  client = createApiClient(),
): Promise<SaveFieldOutcome> {
  return changeField(id, { before }, client);
}

/** Lets user field `id` hold more than one user (`allowMultiple` true) or only one. */
export function setAllowMultiple(
  id: string,
  allowMultiple: boolean,
  client = createApiClient(),
): Promise<SaveFieldOutcome> {
  return changeField(id, { allowMultiple }, client);
}

/** The field list with `field` changed in its place. */
export function withChangedField(shown: Field[], field: Field): Field[] {
  return shown.map((item) => (item.id === field.id ? field : item));
}

/**
 * The question asked before deleting `field`, what it means, and the button that names the loss:
 * its value goes from every document in use that has one and from any in the Trash, while the
 * documents stay. There is no undo.
 */
export function deleteFieldConfirm(field: Pick<Field, 'name' | 'documentCount'>): {
  question: string;
  description: string;
  confirmLabel: string;
} {
  const count = field.documentCount;
  const what =
    count === 0
      ? 'No documents have a value for it. Any in the Trash that has one loses it.'
      : `Its value will be deleted from ${documentsCount(count)}, and from any in the Trash. ${count === 1 ? 'The document stays.' : 'The documents stay.'}`;
  return {
    question: `Delete the field '${field.name}'?`,
    description: `${what} This can't be undone.`,
    confirmLabel:
      count === 0
        ? 'Delete field'
        : `Delete field and ${String(count)} ${count === 1 ? 'value' : 'values'}`,
  };
}

/** What came of deleting a field: gone (also when someone deleted it first), or not, with why. */
export type DeleteFieldOutcome = { kind: 'deleted' } | { kind: 'failed'; note: string };

/**
 * Turns the answer to `DELETE /api/v1/fields/:id` (status 0 when the api didn't answer) into what
 * the Fields page does next.
 */
export function deleteFieldOutcome(status: number, body: unknown): DeleteFieldOutcome {
  if (status === 204) return { kind: 'deleted' };
  const problem = Problem.safeParse(body).data;
  if (problem?.code === 'field_not_found') return { kind: 'deleted' };
  return {
    kind: 'failed',
    note: `Not deleted. ${problem?.code === 'not_allowed' ? problem.detail : troubleText(body)}`,
  };
}

/** The field list without field `id`. */
export function withoutField(shown: Field[], id: string): Field[] {
  return shown.filter((item) => item.id !== id);
}
