import { z } from 'zod';
import { conditionFits } from './condition-choices';
import type { Field } from './field-list';
import { type DocumentFilter, takesPicks } from './filter-address';
import { andList } from './and-list';

// Parts of a filter link that name things gone since (a deleted tag or field, a removed option, a
// user no longer in the organization): the documents list call answers `404` naming them, one
// kind at a time; the page drops just those parts, asks again, and says what it dropped.

/** The kinds of id a documents list call can name as unknown. */
type BadKind = 'tag' | 'field' | 'option' | 'user';

/** The ids of one kind a documents list answer names as unknown. */
export interface BadIds {
  kind: BadKind;
  ids: readonly string[];
}

/**
 * One part dropped from a filter: a tag, a field's whole condition (its field gone, or the
 * condition unreadable: one its field's type doesn't take, `id` naming the field), or one value of a
 * condition.
 */
export type DroppedPart =
  | { kind: 'tag' | 'field' | 'unreadable'; id: string }
  | { kind: 'option' | 'user'; id: string; fieldId: string };

const ids = z.array(z.string());
const BadIdsAnswer = z.discriminatedUnion('code', [
  z.object({ code: z.literal('tag_not_found'), tagIds: ids }),
  z.object({ code: z.literal('field_not_found'), fieldIds: ids }),
  z.object({ code: z.literal('option_not_found'), optionIds: ids }),
  z.object({ code: z.literal('user_not_found'), userIds: ids }),
]);

/**
 * The unknown ids a documents list answer names (`404 tag_not_found`, `field_not_found`,
 * `option_not_found` or `user_not_found`); none for any other answer.
 */
export function badIdsOf(status: number, body: unknown): BadIds | undefined {
  if (status !== 404) return undefined;
  const parsed = BadIdsAnswer.safeParse(body);
  if (!parsed.success) return undefined;
  const answer = parsed.data;
  switch (answer.code) {
    case 'tag_not_found':
      return { kind: 'tag', ids: answer.tagIds };
    case 'field_not_found':
      return { kind: 'field', ids: answer.fieldIds };
    case 'option_not_found':
      return { kind: 'option', ids: answer.optionIds };
    case 'user_not_found':
      return { kind: 'user', ids: answer.userIds };
  }
}

/**
 * `filter` without the parts `bad` names, and which parts those were: a tag leaves the tags, a
 * field takes its whole condition with it, and an option or user leaves the conditions that pick
 * it, each of which goes only when nothing is left to pick. Nothing is dropped for ids the filter
 * doesn't hold.
 */
export function withoutBadIds(
  filter: DocumentFilter,
  bad: BadIds,
): { filter: DocumentFilter; dropped: DroppedPart[] } {
  const gone = new Set(bad.ids.map((id) => id.toLowerCase()));
  const dropped: DroppedPart[] = [];
  if (bad.kind === 'tag') {
    const tagIds = filter.tagIds.filter((id) => {
      if (gone.has(id)) dropped.push({ kind: 'tag', id });
      return !gone.has(id);
    });
    return { filter: { ...filter, tagIds }, dropped };
  }
  if (bad.kind === 'field') {
    const conditions = filter.conditions.filter(({ fieldId }) => {
      if (gone.has(fieldId)) dropped.push({ kind: 'field', id: fieldId });
      return !gone.has(fieldId);
    });
    return { filter: { ...filter, conditions }, dropped };
  }
  const conditions = filter.conditions.flatMap((condition) => {
    if (!takesPicks(condition.condition) || condition.value === undefined) return [condition];
    const picks = condition.value.split(',');
    const kept = picks.filter((pick) => {
      const id = pick.trim().toLowerCase();
      if (gone.has(id)) dropped.push({ kind: bad.kind, id, fieldId: condition.fieldId });
      return !gone.has(id);
    });
    if (kept.length === picks.length) return [condition];
    return kept.length === 0 ? [] : [{ ...condition, value: kept.join(',') }];
  });
  return { filter: { ...filter, conditions }, dropped };
}

/** `filter` without the conditions on the fields `fieldIds`, each dropped as unreadable. */
function withoutUnreadable(
  filter: DocumentFilter,
  fieldIds: ReadonlySet<string>,
): { filter: DocumentFilter; dropped: DroppedPart[] } {
  const dropped: DroppedPart[] = [];
  const conditions = filter.conditions.filter(({ fieldId }) => {
    if (fieldIds.has(fieldId)) dropped.push({ kind: 'unreadable', id: fieldId });
    return !fieldIds.has(fieldId);
  });
  return { filter: { ...filter, conditions }, dropped };
}

/**
 * `filter` without the conditions that don't fit their field's type in `fields` (the
 * organization's field list), such as a hand-edited `on:2026-02-30` on a date field, and which
 * those were. A condition on a field the list doesn't hold is kept: the api names it as unknown.
 */
export function withoutUnfit(
  filter: DocumentFilter,
  fields: readonly Field[],
): { filter: DocumentFilter; dropped: DroppedPart[] } {
  const unfit = filter.conditions.filter((condition) => {
    const field = fields.find(({ id }) => id === condition.fieldId);
    return field !== undefined && !conditionFits(field, condition);
  });
  return withoutUnreadable(filter, new Set(unfit.map(({ fieldId }) => fieldId)));
}

const Refused = z.object({
  code: z.literal('validation_failed'),
  errors: z.array(z.object({ field: z.string(), message: z.string() })),
});

/**
 * For a documents list answer refusing the field conditions as unreadable (`400 validation_failed`
 * on `field`, each message starting with the field's name), `filter` without those conditions and
 * which they were: the ones named, by their field's name in `fields`, or every condition when none
 * can be told apart. None for any other answer.
 */
export function withoutRefused(
  status: number,
  body: unknown,
  filter: DocumentFilter,
  fields: readonly Field[],
): { filter: DocumentFilter; dropped: DroppedPart[] } | undefined {
  if (status !== 400) return undefined;
  const parsed = Refused.safeParse(body);
  if (!parsed.success) return undefined;
  const messages = parsed.data.errors
    .filter(({ field }) => field === 'field')
    .map(({ message }) => message);
  if (messages.length === 0) return undefined;
  const named = filter.conditions.filter(({ fieldId }) => {
    const name = fields.find(({ id }) => id === fieldId)?.name;
    return name !== undefined && messages.some((message) => message.startsWith(`${name}: `));
  });
  const refused = named.length > 0 ? named : filter.conditions;
  return withoutUnreadable(filter, new Set(refused.map(({ fieldId }) => fieldId)));
}

/** How one kind of dropped part is spoken of. */
interface Words {
  /** One part, named: "The tag". */
  one: string;
  /** Several parts, named: "The tags". */
  many: string;
  /** One part, unnamed: "A tag". */
  unnamed: string;
  /** Several parts, unnamed, after their count: "tags". */
  plural: string;
  /** What became of one part, and of several. */
  gone: [one: string, many: string];
}

/**
 * What became of the parts named `names` (`undefined` for a name no longer known): naming them when
 * every name is known, else counting them as parts of the link.
 */
function goneSentence(names: readonly (string | undefined)[], words: Words): string {
  const known = names.filter((name) => name !== undefined);
  const [one, many] = words.gone;
  if (known.length < names.length) {
    return names.length === 1
      ? `${words.unnamed} in this link ${one}`
      : `${String(names.length)} ${words.plural} in this link ${many}`;
  }
  const quoted = andList(known.map((name) => `'${name}'`));
  return names.length === 1 ? `${words.one} ${quoted} ${one}` : `${words.many} ${quoted} ${many}`;
}

const tagWords: Words = {
  one: 'The tag',
  many: 'The tags',
  unnamed: 'A tag',
  plural: 'tags',
  gone: ['no longer exists', 'no longer exist'],
};
const fieldWords: Words = {
  one: 'The field',
  many: 'The fields',
  unnamed: 'A field',
  plural: 'fields',
  gone: ['no longer exists', 'no longer exist'],
};
/** Conditions that couldn't be read, named by their field. */
const unreadableWords: Words = {
  one: 'The condition on',
  many: 'The conditions on',
  unnamed: 'A condition',
  plural: 'conditions',
  gone: ["couldn't be read, so it was left out", "couldn't be read, so they were left out"],
};
/** Users, named by name; one no longer known reads "a teammate", as on its chip. */
const userWords: Words = {
  one: 'The user',
  many: 'The users',
  unnamed: 'A teammate',
  plural: 'teammates',
  gone: ['is no longer in this organization', 'are no longer in this organization'],
};
/** How removed options are spoken of, from the field named `field` (none: no longer known). */
const optionWords = (field: string | undefined): Words => {
  const from = field === undefined ? 'its field' : field;
  return {
    one: 'The option',
    many: 'The options',
    unnamed: 'An option',
    plural: 'options',
    gone: [`was removed from ${from}`, `were removed from ${from}`],
  };
};

/** The first letter of `text` in lower case, to carry on a sentence. */
const carryOn = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * The one note saying what was dropped from the filter, from every round of asking: tags, fields,
 * options (by field) and users, each named from `names` (ids to names, as the page knows them)
 * where it can; none when nothing was dropped.
 */
export function droppedNote(
  dropped: readonly DroppedPart[],
  names: ReadonlyMap<string, string>,
): string | undefined {
  const named = (parts: readonly DroppedPart[]) => parts.map(({ id }) => names.get(id));
  const ofKind = (kind: DroppedPart['kind']) => dropped.filter((part) => part.kind === kind);
  const sentences: string[] = [];
  const tags = ofKind('tag');
  if (tags.length > 0) sentences.push(goneSentence(named(tags), tagWords));
  const fields = ofKind('field');
  if (fields.length > 0) sentences.push(goneSentence(named(fields), fieldWords));
  const unreadable = ofKind('unreadable');
  if (unreadable.length > 0) sentences.push(goneSentence(named(unreadable), unreadableWords));
  const options = dropped.filter(
    (part): part is Extract<DroppedPart, { fieldId: string }> => part.kind === 'option',
  );
  for (const fieldId of new Set(options.map((part) => part.fieldId))) {
    const fromField = options.filter((part) => part.fieldId === fieldId);
    sentences.push(goneSentence(named(fromField), optionWords(names.get(fieldId))));
  }
  const users = ofKind('user');
  if (users.length > 0) sentences.push(goneSentence(named(users), userWords));
  const [first, ...rest] = sentences;
  return first === undefined ? undefined : [first, ...rest.map(carryOn)].join('; ');
}
