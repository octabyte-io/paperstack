import { type ConditionWord, conditionWords } from '@paperstack/search-words';
import { placeKey } from './folder-picker';
import { filterConditionsMax, filterFullNote, filterPartsMax, filterTagsMax } from './tag-limits';

// The documents list's whole filter as the page address carries it: exactly the documents list
// call's own shape (see the ADR on a field filter being one repeated parameter per condition),
// `?tag=<tagId>` and `?field=<fieldId>:<condition>:<value>`, each repeated, with the folder in the
// page path. Tags and fields are named by id, so a link survives a rename. The viewer's time zone
// goes to the api as `tz` but never into the address: a shared link means each reader's own day.

/** The query parameters the filter takes in the address and the documents list call. */
const tagQuery = 'tag';
const fieldQuery = 'field';
/** The api's time zone parameter, kept out of the address. */
const timeZoneQuery = 'tz';

// Stands in for the page's own origin when an address is only a path and query.
const here = 'http://paperstack.invalid';

// Every condition word of the filter's grammar, whichever field types offer them: the same words
// field words are written from.
export type { ConditionWord };

/** The condition words whose value is the picks (option ids, or user ids and `me`), comma-separated. */
const pickWords: ReadonlySet<ConditionWord> = new Set(['any', 'all']);

/** Whether `word`'s value is picks: option ids, or user ids and `me`, separated by commas. */
export const takesPicks = (word: ConditionWord): boolean => pickWords.has(word);

/**
 * Whether `word`'s value is a comma list, read as several values: the picks of `any` and `all`, and
 * the two ends of `between`. Any other value is one value, commas and all.
 */
export const takesList = (word: ConditionWord): boolean => takesPicks(word) || word === 'between';

/** One field condition: a field id (lower case), a condition word and its value as written. */
export interface FieldCondition {
  fieldId: string;
  condition: ConditionWord;
  /**
   * Everything after the second colon, colons and commas included (several values are
   * comma-separated); none for `empty` and `filled`.
   */
  value: string | undefined;
}

/** The documents list's filter: the chosen tags' ids and the field conditions, each in order. */
export interface DocumentFilter {
  tagIds: string[];
  conditions: FieldCondition[];
}

const fieldId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isConditionWord = (word: string): word is ConditionWord =>
  (conditionWords as readonly string[]).includes(word);

/** Whether each of `count` comma-separated parts of `value` holds something (any count if none). */
function listOf(value: string, count?: number): boolean {
  const parts = value.split(',');
  return (count === undefined || parts.length === count) && parts.every((part) => part.trim());
}

/**
 * Whether `value` has the form `condition` takes, whatever the field's type: none for `empty` and
 * `filled`, two ends for `between`, one or more values for `any` and `all`, one for the rest.
 */
function valueFits(condition: ConditionWord, value: string | undefined): boolean {
  if (condition === 'empty' || condition === 'filled') return value === undefined;
  if (value === undefined || value.trim() === '') return false;
  if (condition === 'between') return listOf(value, 2);
  return takesPicks(condition) ? listOf(value) : true;
}

/** One `field` value read into a condition, or `undefined` when it can't be read. */
function readCondition(text: string): FieldCondition | undefined {
  const [id = '', condition = '', ...rest] = text.split(':');
  const written = rest.length === 0 ? undefined : rest.join(':');
  // `empty:` with nothing after the colon is the same as `empty`.
  const value =
    written === '' && (condition === 'empty' || condition === 'filled') ? undefined : written;
  if (!fieldId.test(id.toLowerCase()) || !isConditionWord(condition)) return undefined;
  if (!valueFits(condition, value)) return undefined;
  return { fieldId: id.toLowerCase(), condition, value };
}

/** Every value of `name` in a page query, in order. */
function valuesOf(query: Record<string, string | string[] | undefined>, name: string): string[] {
  const value = query[name];
  return Array.isArray(value) ? value : value === undefined ? [] : [value];
}

/** The note for a link over the caps; the tag-only note when only tags were left out. */
function capNote(tagsLeftOut: boolean, conditionsLeftOut: boolean): string | undefined {
  if (conditionsLeftOut) {
    return `A filter can have at most ${String(filterConditionsMax)} field conditions, and ${String(filterPartsMax)} tags and field conditions together, so the rest of this link was left out`;
  }
  if (tagsLeftOut) {
    return `${filterFullNote}, so only the first ${String(filterTagsMax)} in this link are used`;
  }
  return undefined;
}

/**
 * The filter in a page query: tag ids in order, each once, in lower case as the api answers them;
 * field conditions in order, each field once (the first condition on it). Parts that can't be read
 * (a blank tag, a condition with no field id, an unknown condition word or a value of the wrong
 * form) are left out. A link over the caps keeps its tags (up to 10), then field conditions up to
 * 5 and up to 10 in all, with a note that the rest were left out.
 */
export function readFilter(query: Record<string, string | string[] | undefined>): {
  filter: DocumentFilter;
  note?: string;
} {
  const tagIds = [
    ...new Set(
      valuesOf(query, tagQuery)
        .filter((id) => id !== '')
        .map((id) => id.toLowerCase()),
    ),
  ];
  const conditions: FieldCondition[] = [];
  for (const condition of valuesOf(query, fieldQuery).map(readCondition)) {
    if (condition && !conditions.some((kept) => kept.fieldId === condition.fieldId)) {
      conditions.push(condition);
    }
  }
  const keptTags = tagIds.slice(0, filterTagsMax);
  const room = Math.min(filterConditionsMax, filterPartsMax - keptTags.length);
  const keptConditions = conditions.slice(0, room);
  const note = capNote(keptTags.length < tagIds.length, keptConditions.length < conditions.length);
  return {
    filter: { tagIds: keptTags, conditions: keptConditions },
    ...(note === undefined ? {} : { note }),
  };
}

/** A condition as the `field` parameter writes it. */
const conditionText = ({ fieldId, condition, value }: FieldCondition) =>
  value === undefined ? `${fieldId}:${condition}` : `${fieldId}:${condition}:${value}`;

/** A query value encoded for an address, leaving `:` and `,` as they are so it reads by hand. */
const readableValue = (text: string) =>
  encodeURIComponent(text).replace(/%3A/giu, ':').replace(/%2C/giu, ',');

/**
 * The address (path and query) of `current` filtered by `filter`, or unfiltered when it is empty.
 * The rest of the query is kept; a `tz` is taken out.
 */
export function filterAddress(current: string, filter: DocumentFilter): string {
  const url = new URL(current, here);
  for (const name of [tagQuery, fieldQuery, timeZoneQuery]) url.searchParams.delete(name);
  for (const id of filter.tagIds) url.searchParams.append(tagQuery, id);
  const fields = filter.conditions.map(
    (condition) => `${fieldQuery}=${readableValue(conditionText(condition))}`,
  );
  const query = [url.searchParams.toString(), ...fields].filter((part) => part !== '').join('&');
  return query === '' ? url.pathname : `${url.pathname}?${query}`;
}

/** Whether `filter` holds anything, a tag or a condition. */
const filtering = (filter: DocumentFilter): boolean =>
  filter.tagIds.length > 0 || filter.conditions.length > 0;

/** `filter` without the condition on field `fieldId`. */
export const withoutCondition = (filter: DocumentFilter, fieldId: string): DocumentFilter => ({
  ...filter,
  conditions: filter.conditions.filter((condition) => condition.fieldId !== fieldId),
});

/**
 * The documents list call's query for the open folder (an id; none at the top) filtered by
 * `filter`, in the viewer's time zone `timeZone` when known: the documents directly in the folder;
 * at the top, those in no folder, or every document once anything is in the filter (a filter looks
 * through the whole list).
 */
export function documentsQuery(
  folderId: string | undefined,
  filter: DocumentFilter,
  timeZone: string | undefined,
): { folder?: string; tag?: string[]; field?: string[]; tz?: string } {
  const folder =
    folderId !== undefined
      ? { folder: folderId }
      : filtering(filter)
        ? {}
        : { folder: placeKey(null) };
  return {
    ...folder,
    ...(filter.tagIds.length === 0 ? {} : { tag: [...filter.tagIds] }),
    ...(filter.conditions.length === 0 ? {} : { field: filter.conditions.map(conditionText) }),
    ...(timeZone === undefined ? {} : { tz: timeZone }),
  };
}
