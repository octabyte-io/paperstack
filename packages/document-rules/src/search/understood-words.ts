import { builtInKeys, fieldTypes } from '@paperstack/search-words';
import { z } from 'zod';

// What the api answers about the search words it read (see the ADR on search words being read by
// the api into plain conditions): every word as understood on each page of results, or every word
// it could not understand in a `search_words_not_understood` problem. Both are a public contract.

/** Where a word sits in the search words typed: its text and its start and end (exclusive). */
const Place = {
  text: z.string().meta({ description: 'The word as typed, its `-` and quotes included.' }),
  start: z.int().meta({ description: 'Where the word starts in `q` (a UTF-16 index).' }),
  end: z.int().meta({ description: 'Where the word ends in `q` (a UTF-16 index, exclusive).' }),
  negated: z.boolean().meta({ description: 'Whether the word starts with `-` (not).' }),
};

/** The key of a key word: a built-in key, or the field its name (or quoted name) found. */
export const SearchKey = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('builtin'), name: z.enum(builtInKeys) }),
    z.object({
      kind: z.literal('field'),
      id: z.string(),
      name: z.string(),
      type: z.enum(fieldTypes),
    }),
  ])
  .meta({ id: 'SearchKey' });

export type SearchKey = z.infer<typeof SearchKey>;

const Named = z.object({ id: z.string(), name: z.string() });

/** A number as stored: digits, maybe a dot and a minus. */
const NumberText = z.string();

/** What a key word's value resolved to. */
export const SearchValue = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('tags'), tags: z.array(Named) }),
    z.object({ kind: z.literal('options'), options: z.array(Named) }),
    z.object({
      kind: z.literal('people'),
      people: z.array(z.object({ id: z.string(), name: z.string(), email: z.string() })),
    }),
    z.object({
      kind: z.literal('file_types'),
      mimeTypes: z
        .array(z.string())
        .meta({ description: 'MIME types; `image/*` stands for any picture.' }),
    }),
    z.object({
      kind: z.literal('dates'),
      from: z.iso
        .datetime()
        .nullable()
        .meta({ description: 'The first moment in the range; `null` for no start.' }),
      to: z.iso
        .datetime()
        .nullable()
        .meta({ description: 'The moment just after the range; `null` for no end.' }),
    }),
    z.object({
      kind: z.literal('number'),
      op: z.enum(['=', '>', '>=', '<', '<=']),
      value: NumberText,
    }),
    z.object({
      kind: z.literal('number_range'),
      from: NumberText.nullable(),
      to: NumberText.nullable(),
    }),
    z.object({ kind: z.literal('text'), match: z.enum(['contains', 'is']), value: z.string() }),
    z.object({ kind: z.literal('yes_no'), value: z.boolean() }),
    z.object({
      kind: z.literal('filled'),
      of: SearchKey.meta({ description: 'The key `has:` or `no:` asks about.' }),
    }),
  ])
  .meta({ id: 'SearchValue' });

export type SearchValue = z.infer<typeof SearchValue>;

/** One part of the search words as understood, in the order typed. */
export const UnderstoodWord = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('free'),
      ...Place,
      quoted: z.boolean().meta({ description: 'Whether the word was written in quotes.' }),
    }),
    z.object({ kind: z.literal('key'), ...Place, key: SearchKey, value: SearchValue }),
  ])
  .meta({ id: 'UnderstoodSearchWord' });

export type UnderstoodWord = z.infer<typeof UnderstoodWord>;

/** Why a search word was not understood. */
const searchWordProblemKinds = [
  'unknown_key',
  'unknown_value',
  'wrong_value',
  'missing_value',
  'too_many_words',
  'several_people',
  'builtin_key_wins',
] as const;
export type SearchWordProblemKind = (typeof searchWordProblemKinds)[number];

/** One search word that was not understood. */
export const SearchWordProblem = z
  .object({
    word: z.string().meta({ description: 'The word as typed, its `-` and quotes included.' }),
    start: Place.start,
    end: Place.end,
    kind: z.enum(searchWordProblemKinds),
    suggestion: z
      .string()
      .optional()
      .meta({ description: 'A guess at the whole word meant, to put in its place.' }),
    choices: z
      .array(z.string())
      .optional()
      .meta({ description: 'With `several_people`: whole words naming each person, by email.' }),
    key: SearchKey.optional().meta({
      description:
        'The key the word was read as, when one was found: a built-in key, or the field its name found (with `unknown_key`, only `has` or `no`).',
    }),
    example: z.string().optional().meta({
      description:
        "With `wrong_value` on a select or multi-select field: its first option's name, to show as an example.",
    }),
    cap: z
      .object({
        words: z.enum(['free', 'key', 'field']),
        most: z.int(),
        count: z.int(),
      })
      .optional()
      .meta({
        description:
          'With `too_many_words`: which words are capped, how many a search takes and how many were typed.',
      }),
  })
  .meta({ id: 'SearchWordProblem' });

export type SearchWordProblem = z.infer<typeof SearchWordProblem>;
