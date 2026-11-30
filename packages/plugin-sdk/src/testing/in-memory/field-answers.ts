// The organization's fields and their options, as the real api answers them: listed in the
// organization's order with how many documents the caller sees have a value, created, renamed,
// moved and deleted (one field per name ignoring case, never past the shared caps), and a select
// or multi-select field's options added, changed and removed.
import {
  fieldNameMaxLength,
  fieldOptionsMax,
  optionNameMaxLength,
  organizationFieldsMax,
} from '@paperstack/limits';

import type { Answer } from './answer.js';
import { resolved } from './public-file.js';
import { Refusal, validationFailed } from './refusal.js';
import { documentsInUse } from './seen.js';
import { type Sight, sightOf } from './sight.js';
import {
  isId,
  type NewEvent,
  type StoredField,
  type StoredOption,
  type StoredValue,
  type World,
} from './world.js';

/** The 12 option colors, as the public file lists them. */
const colors = (
  resolved({ $ref: '#/components/schemas/FieldOption' }).properties?.color?.enum ?? []
).filter((color) => typeof color === 'string');

/** Spaces trimmed and every run of them squeezed to one, as names are read. */
const squeezed = (text: string) => text.replace(/\s+/gu, ' ').trim();

/** Whether fields of `type` list options to choose from. */
const hasOptions = (field: StoredField): boolean =>
  field.type === 'select' || field.type === 'multi_select';

/** The option ids `value` holds: a select field's one, or a multi-select field's list. */
export const optionIdsIn = (value: StoredValue | undefined): readonly string[] =>
  typeof value === 'string' ? [value] : Array.isArray(value) ? (value as readonly string[]) : [];

/** The option `option` as answers give it, counting the documents in use `sight` sees with it. */
function optionAnswer(world: World, sight: Sight, field: StoredField, option: StoredOption) {
  const documentCount = documentsInUse(world, sight).filter((document) =>
    optionIdsIn(document.values.get(field.id)).includes(option.id),
  ).length;
  return { id: option.id, name: option.name, color: option.color, documentCount };
}

/** A field as answers give it: only a user field says `allowMultiple`, only an option field its options. */
function fieldAnswer(world: World, sight: Sight, field: StoredField) {
  const documentCount = documentsInUse(world, sight).filter((document) =>
    document.values.has(field.id),
  ).length;
  const base = { id: field.id, name: field.name, documentCount, type: field.type };
  if (field.type === 'user') return { ...base, allowMultiple: field.allowMultiple };
  if (hasOptions(field)) {
    return {
      ...base,
      options: field.options.map((option) => optionAnswer(world, sight, field, option)),
    };
  }
  return base;
}

const fieldNotFound = () =>
  new Refusal('field_not_found', 'This field does not exist or you cannot see it.');

const optionNotFound = () =>
  new Refusal('option_not_found', 'This option does not exist in this field.');

export const fieldHasNoOptions = () =>
  new Refusal('field_has_no_options', 'Only select and multi-select fields have options.');

/** The field `id` names, or `404 field_not_found` for a malformed, unknown or another organization's id. */
export function fieldOf(world: World, id: string): StoredField {
  const field = isId(id) ? world.fieldById(id.toLowerCase()) : undefined;
  if (!field) throw fieldNotFound();
  return field;
}

/** The option `id` names among `field`'s, or `404 option_not_found`. */
export function optionOf(field: StoredField, id: string): StoredOption {
  const option = isId(id) ? field.options.find((one) => one.id === id.toLowerCase()) : undefined;
  if (!option) throw optionNotFound();
  return option;
}

/** A name as sent, squeezed; `400 validation_failed` on `name` when it can't be one. */
function nameOf(sent: string, what: 'Field' | 'Option', max: number): string {
  const name = squeezed(sent);
  const message =
    name === ''
      ? `${what} name can't be empty.`
      : Array.from(name).length > max
        ? `Must be at most ${String(max)} characters.`
        : undefined;
  if (message) throw validationFailed([{ field: 'name', message }]);
  return name;
}

/** Ids in their order after moving `id` to sit directly above `before`, or to the end when `null`. */
function movedOrder(order: readonly string[], id: string, before: string | null): string[] {
  if (before === id) return [...order];
  const rest = order.filter((other) => other !== id);
  const at = before === null ? rest.length : rest.indexOf(before);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** Each value of `after` that really changes the one in `before`, as `{ from, to }`. */
function changedValues(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): Record<string, { from: unknown; to: unknown }> {
  return Object.fromEntries(
    Object.entries(after).flatMap(([key, to]) =>
      to === undefined || to === before[key] ? [] : [[key, { from: before[key], to }]],
    ),
  );
}

/** Where `before` (sent as a field's or an option's id) puts a thing: `undefined` stays, `null` the end. */
function placeOf(
  before: unknown,
  ids: readonly string[],
  notFound: () => Refusal,
): string | null | undefined {
  if (before === undefined || before === null) return before;
  const id = typeof before === 'string' ? before.toLowerCase() : '';
  if (!isId(id) || !ids.includes(id)) throw notFound();
  return id;
}

const listFields: Answer = ({ world, caller }) => {
  const sight = sightOf(world, caller);
  return {
    status: 200,
    body: {
      items: world.fields.map((field) => fieldAnswer(world, sight, field)),
      nextCursor: null,
    },
  };
};

/** `409 field_name_taken` when a field other than `except` has `name` ignoring case, carrying it. */
function claimFieldName(world: World, sight: Sight, name: string, except?: StoredField): void {
  const taken = world.fields.find(
    (field) => field !== except && field.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) {
    throw new Refusal('field_name_taken', `A field named '${taken.name}' already exists.`, {
      field: fieldAnswer(world, sight, taken),
    });
  }
}

const allowMultipleUserOnly = () =>
  validationFailed([{ field: 'allowMultiple', message: 'Only user fields take this setting.' }]);

interface FieldInput {
  readonly name?: string;
  readonly type?: StoredField['type'];
  readonly allowMultiple?: boolean;
  readonly before?: string | null;
}

const createField: Answer = ({ world, caller, body }) => {
  const input = body as FieldInput;
  const type = input.type ?? 'text';
  const errors = [
    ...(squeezed(input.name ?? '') === ''
      ? [{ field: 'name', message: "Field name can't be empty." }]
      : Array.from(squeezed(input.name ?? '')).length > fieldNameMaxLength
        ? [{ field: 'name', message: `Must be at most ${String(fieldNameMaxLength)} characters.` }]
        : []),
    ...(input.allowMultiple !== undefined && type !== 'user'
      ? [{ field: 'allowMultiple', message: 'Only user fields take this setting.' }]
      : []),
  ];
  if (errors.length > 0) throw validationFailed(errors);
  const name = squeezed(input.name ?? '');
  const sight = sightOf(world, caller);
  if (world.fields.length >= organizationFieldsMax) {
    throw new Refusal(
      'too_many_fields',
      `An organization can have at most ${String(organizationFieldsMax)} fields.`,
    );
  }
  claimFieldName(world, sight, name);
  const field: StoredField = {
    id: crypto.randomUUID(),
    name,
    type,
    allowMultiple: input.allowMultiple ?? false,
    options: [],
  };
  world.fields.push(field);
  world.send(caller, { name: 'field.created', subject: { kind: 'field', id: field.id }, data: {} });
  return { status: 201, body: fieldAnswer(world, sight, field) };
};

/** How many documents, trashed ones too, hold more than one user in `field`. */
const documentsWithSeveralUsers = (world: World, field: StoredField) =>
  [...world.documents.values()].filter((document) => {
    const value = document.values.get(field.id);
    return Array.isArray(value) && value.length > 1;
  }).length;

const updateField: Answer = ({ world, caller, path, body }) => {
  const input = body as FieldInput;
  const name =
    input.name === undefined ? undefined : nameOf(input.name, 'Field', fieldNameMaxLength);
  const field = fieldOf(world, path.id ?? '');
  const order = world.fields.map((one) => one.id);
  const before = placeOf(input.before, order, fieldNotFound);
  const sight = sightOf(world, caller);
  const { allowMultiple } = input;
  if (allowMultiple !== undefined) {
    if (field.type !== 'user') throw allowMultipleUserOnly();
    const several = allowMultiple ? 0 : documentsWithSeveralUsers(world, field);
    if (several > 0) {
      throw new Refusal(
        'field_has_multiple_people',
        `${several === 1 ? '1 document has' : `${String(several)} documents have`} more than one person in ${field.name}. Leave one on each first.`,
        { documentCount: several },
      );
    }
  }
  if (name !== undefined) claimFieldName(world, sight, name, field);
  const ids = before === undefined ? order : movedOrder(order, field.id, before);
  const changes = changedValues(
    { name: field.name, place: order.indexOf(field.id) + 1, allowMultiple: field.allowMultiple },
    { name, place: ids.indexOf(field.id) + 1, allowMultiple },
  );
  field.name = name ?? field.name;
  field.allowMultiple = allowMultiple ?? field.allowMultiple;
  world.fields = ids.map((id) => world.fieldById(id)).filter((one) => one !== undefined);
  if (Object.keys(changes).length > 0) {
    world.send(caller, {
      name: 'field.updated',
      subject: { kind: 'field', id: field.id },
      data: { changes },
    });
  }
  return { status: 200, body: fieldAnswer(world, sight, field) };
};

const deleteField: Answer = ({ world, caller, path }) => {
  const field = fieldOf(world, path.id ?? '');
  // Each option's name is known to its entry before the field goes.
  for (const option of field.options) world.nameOf({ kind: 'option', id: option.id });
  world.nameOf({ kind: 'field', id: field.id });
  world.fields = world.fields.filter((one) => one !== field);
  for (const document of world.documents.values()) document.values.delete(field.id);
  const started = field.options.map((option): NewEvent => ({
    name: 'option.deleted',
    subject: { kind: 'option', id: option.id },
    data: { fieldId: field.id },
  }));
  world.sendAll(caller, [
    { name: 'field.deleted', subject: { kind: 'field', id: field.id }, data: {}, started },
  ]);
  return { status: 204 };
};

/** The field `id` names, when it has options: else `404 field_not_found`, then `400 field_has_no_options`. */
function optionFieldOf(world: World, id: string): StoredField {
  const field = fieldOf(world, id);
  if (!hasOptions(field)) throw fieldHasNoOptions();
  return field;
}

/** `409 option_name_taken` when an option of `field` other than `except` has `name` ignoring case. */
function claimOptionName(
  world: World,
  sight: Sight,
  field: StoredField,
  name: string,
  except?: StoredOption,
): void {
  const taken = field.options.find(
    (option) => option !== except && option.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) {
    throw new Refusal('option_name_taken', `An option named '${taken.name}' already exists.`, {
      option: optionAnswer(world, sight, field, taken),
    });
  }
}

interface OptionInput {
  readonly name?: string;
  readonly color?: string;
  readonly before?: string | null;
}

const createFieldOption: Answer = ({ world, caller, path, body }) => {
  const input = body as OptionInput;
  const name = nameOf(input.name ?? '', 'Option', optionNameMaxLength);
  const field = optionFieldOf(world, path.id ?? '');
  if (field.options.length >= fieldOptionsMax) {
    throw new Refusal(
      'too_many_options',
      `A field can have at most ${String(fieldOptionsMax)} options.`,
    );
  }
  const sight = sightOf(world, caller);
  claimOptionName(world, sight, field, name);
  const option: StoredOption = {
    id: crypto.randomUUID(),
    name,
    color: input.color ?? colors[Math.floor(Math.random() * colors.length)] ?? 'gray',
  };
  field.options.push(option);
  world.send(caller, {
    name: 'option.created',
    subject: { kind: 'option', id: option.id },
    data: { fieldId: field.id },
  });
  return { status: 201, body: optionAnswer(world, sight, field, option) };
};

const updateFieldOption: Answer = ({ world, caller, path, body }) => {
  const input = body as OptionInput;
  const name =
    input.name === undefined ? undefined : nameOf(input.name, 'Option', optionNameMaxLength);
  const field = optionFieldOf(world, path.id ?? '');
  const option = optionOf(field, path.optionId ?? '');
  const order = field.options.map((one) => one.id);
  const before = placeOf(input.before, order, optionNotFound);
  const sight = sightOf(world, caller);
  if (name !== undefined) claimOptionName(world, sight, field, name, option);
  const ids = before === undefined ? order : movedOrder(order, option.id, before);
  const changes = changedValues(
    { name: option.name, color: option.color, place: order.indexOf(option.id) + 1 },
    { name, color: input.color, place: ids.indexOf(option.id) + 1 },
  );
  option.name = name ?? option.name;
  option.color = input.color ?? option.color;
  field.options = ids
    .map((id) => field.options.find((one) => one.id === id))
    .filter((one) => one !== undefined);
  if (Object.keys(changes).length > 0) {
    world.send(caller, {
      name: 'option.updated',
      subject: { kind: 'option', id: option.id },
      data: { fieldId: field.id, changes },
    });
  }
  return { status: 200, body: optionAnswer(world, sight, field, option) };
};

const deleteFieldOption: Answer = ({ world, caller, path }) => {
  const field = optionFieldOf(world, path.id ?? '');
  const option = optionOf(field, path.optionId ?? '');
  world.nameOf({ kind: 'option', id: option.id });
  field.options = field.options.filter((one) => one !== option);
  for (const document of world.documents.values()) {
    const left = optionIdsIn(document.values.get(field.id)).filter((id) => id !== option.id);
    if (left.length === 0) document.values.delete(field.id);
    else if (field.type === 'multi_select') document.values.set(field.id, left);
  }
  world.send(caller, {
    name: 'option.deleted',
    subject: { kind: 'option', id: option.id },
    data: { fieldId: field.id },
  });
  return { status: 204 };
};

export const fieldAnswers: Readonly<Record<string, Answer>> = {
  listFields,
  createField,
  updateField,
  deleteField,
  createFieldOption,
  updateFieldOption,
  deleteFieldOption,
};
