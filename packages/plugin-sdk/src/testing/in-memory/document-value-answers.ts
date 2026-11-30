// A document's values, changed one field at a time as the real api changes them: set and cleared
// by the field type's rules, a multi-select field's options added and removed one at a time. A
// real change moves the document's updated time and sends `document.value_changed`; setting the
// value already there changes nothing and sends nothing.
import { chosenOptionRule, valueRules, yesNoRule } from '@paperstack/document-rules';
import type { z } from 'zod';

import type { Answer } from './answer.js';
import { documentAnswer } from './document-answers.js';
import { fieldHasNoOptions, fieldOf, optionIdsIn, optionOf } from './field-answers.js';
import { Refusal, validationFailed } from './refusal.js';
import { documentOf } from './seen.js';
import { sightOf } from './sight.js';
import {
  isId,
  type StoredDocument,
  type StoredField,
  type StoredValue,
  type World,
} from './world.js';

/** `value` as `rule` reads it, or `400 validation_failed` with the rule's messages on `value`. */
function checked<T>(rule: z.ZodType<T>, value: unknown): T {
  const read = rule.safeParse(value);
  if (read.success) return read.data;
  throw validationFailed(
    read.error.issues.map((issue) => ({ field: 'value', message: issue.message })),
  );
}

const refused = (message: string) => validationFailed([{ field: 'value', message }]);

const userNotFound = () =>
  new Refusal('user_not_found', 'This user does not exist or you cannot see them.');

/** Most users one user field's value may hold. */
const userValueMax = 100;

/** A user field's value as sent: user ids in the order to keep, each in the organization. */
function usersOf(world: World, field: StoredField, value: unknown, stored: readonly string[]) {
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string')) {
    throw refused('Must be a list of user ids.');
  }
  if (value.length > userValueMax) throw refused(`Send at most ${String(userValueMax)} users.`);
  const userIds = value.map((id) => id.toLowerCase());
  if (new Set(userIds).size < userIds.length) throw refused('The same user is in the list twice.');
  if (userIds.length > 1 && !field.allowMultiple) throw refused('This field takes only one user.');
  const added = userIds.filter((id) => !stored.includes(id));
  if (added.some((id) => !isId(id) || !world.people.has(id))) throw userNotFound();
  return userIds;
}

/** The value `field` takes from `sent`, `null` to clear it. */
function valueFrom(
  world: World,
  document: StoredDocument,
  field: StoredField,
  sent: unknown,
): StoredValue | null {
  switch (field.type) {
    case 'multi_select':
      throw new Refusal(
        'use_option_calls',
        "Add or remove a multi-select field's options one at a time with PUT or DELETE /api/v1/documents/{id}/fields/{fieldId}/options/{optionId}.",
      );
    case 'user': {
      const stored = document.values.get(field.id);
      const ids = usersOf(world, field, sent, Array.isArray(stored) ? stored : []);
      return ids.length === 0 ? null : ids;
    }
    case 'yes_no':
      return checked(yesNoRule, sent);
    case 'select':
      return optionOf(field, checked(chosenOptionRule, sent)).id;
    default:
      return checked(valueRules[field.type], sent);
  }
}

/** A value as the event holds it, a multi-select field's options in the field's order; `null` for none. */
function shortOf(field: StoredField, value: StoredValue | undefined): StoredValue | null {
  if (value === undefined) return null;
  if (field.type !== 'multi_select') return value;
  const chosen = optionIdsIn(value);
  return field.options.filter((option) => chosen.includes(option.id)).map((option) => option.id);
}

const same = (a: StoredValue | null, b: StoredValue | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Changes field `fieldId` on document `id` with `change` (given the field and the stored value,
 * answering the new one, `null` for none), for the caller with Edit on the document: the document
 * is checked first, then the field, then the value. Answers the whole document.
 */
function changeValue(
  change: (
    world: World,
    document: StoredDocument,
    field: StoredField,
    stored: StoredValue | undefined,
  ) => StoredValue | null,
): Answer {
  return ({ world, caller, path }) => {
    const sight = sightOf(world, caller);
    const document = documentOf(world, sight, path.id ?? '', 'edit');
    const field = fieldOf(world, path.fieldId ?? '');
    const stored = document.values.get(field.id);
    const before = shortOf(field, stored);
    const value = change(world, document, field, stored);
    const after = shortOf(field, value ?? undefined);
    if (!same(before, after)) {
      if (value === null) document.values.delete(field.id);
      else document.values.set(field.id, value);
      document.updatedAt = world.now();
      document.updatedBy = caller.user;
      world.send(caller, {
        name: 'document.value_changed',
        subject: { kind: 'document', id: document.id },
        data: { fieldId: field.id, changes: { value: { from: before, to: after } } },
      });
    }
    return { status: 200, body: documentAnswer(world, sightOf(world, caller), document) };
  };
}

/** The field when it is a multi-select field, whose options are added and removed one at a time. */
function multiSelect(field: StoredField): StoredField {
  if (field.type === 'select') {
    throw new Refusal(
      'use_field_call',
      'Choose a select field\'s one option with PUT /api/v1/documents/{id}/fields/{fieldId} and { "value": "<optionId>" }, or clear it with DELETE on the same address.',
    );
  }
  if (field.type !== 'multi_select') throw fieldHasNoOptions();
  return field;
}

const setDocumentFieldValue: Answer = (call) =>
  changeValue((world, document, field) =>
    valueFrom(world, document, field, (call.body as { value?: unknown }).value),
  )(call);

const clearDocumentFieldValue = changeValue(() => null);

/** Adds (`adding`) or removes the option the call names from a multi-select field's value. */
const optionChange =
  (adding: boolean): Answer =>
  (call) =>
    changeValue((_world, _document, field, stored) => {
      const option = optionOf(multiSelect(field), call.path.optionId ?? '');
      const others = optionIdsIn(stored).filter((id) => id !== option.id);
      const ids = adding ? [...others, option.id] : others;
      return ids.length === 0 ? null : ids;
    })(call);

export const documentValueAnswers: Readonly<Record<string, Answer>> = {
  setDocumentFieldValue,
  clearDocumentFieldValue,
  addDocumentFieldOption: optionChange(true),
  removeDocumentFieldOption: optionChange(false),
};
