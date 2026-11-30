import type { BuiltInKey, KeyWord, SearchWordOperator } from '@paperstack/search-words';
import { momentsOf, readDays } from './date-words.js';
import { fileTypeNames, mimeTypesOf } from './file-types.js';
import { builtIn, fieldKey, type KeyReading, listedNames } from './key-reading.js';
import { type Asker, findEach, uniqueById } from './names.js';
import { usersOf } from './users.js';

// What each built-in key's word means (`tag:paid`, `type:pdf`, `by:me`, `after:2024`, `has:due`):
// its value read into a plain condition with ids, or its problem.

/** A built-in key's reader: what a word with that key means, given who asks. */
type BuiltInReader = (word: KeyWord, asker: Asker) => Promise<KeyReading>;

/**
 * `tag:` with one tag's name, or a comma list of them (any of), each ignoring case, plain or `:=`
 * alike; quoted, a name keeps its commas. A name no tag of the organization has is `unknown_value`.
 */
const readTags: BuiltInReader = async (word, { names: lookUp }) => {
  const names = listedNames(word);
  if (!Array.isArray(names)) return names;
  const found = await findEach(
    names,
    (name) => lookUp.tagNamed(name),
    () => lookUp.tagNames(),
  );
  if (!Array.isArray(found)) return found;
  const unique = uniqueById(found);
  return {
    key: builtIn('tag'),
    value: { kind: 'tags', tags: unique },
    condition: { on: 'tags', kind: 'any', ids: unique.map((tag) => tag.id), not: false },
  };
};

/**
 * `type:` with a type name or exact MIME type, or a comma list of them (any of), each ignoring
 * case (see `mimeTypesOf`), plain or `:=` alike. Anything else is `unknown_value`.
 */
const readFileTypes: BuiltInReader = async (word) => {
  const names = listedNames(word);
  if (!Array.isArray(names)) return names;
  const found = await findEach(names, mimeTypesOf, () => fileTypeNames);
  if (!Array.isArray(found)) return found;
  const mimeTypes = [...new Set(found.flat())];
  return {
    key: builtIn('type'),
    value: { kind: 'file_types', mimeTypes },
    condition: { on: 'file_types', mimeTypes, not: false },
  };
};

/** `by:` with the users who uploaded (see `usersOf`). */
const readUploaders: BuiltInReader = async (word, asker) => {
  const read = await usersOf(word, asker);
  if ('problem' in read) return read;
  return {
    key: builtIn('by'),
    value: { kind: 'people', people: read.users },
    condition: { on: 'uploaded_by', ids: read.users.map((user) => user.id), not: false },
  };
};

/**
 * `after:`, `before:` or `on:` (`name`) with a date (see `readDays`): the uploaded date after,
 * before or on it (comparing as `op`), each day judged in the asker's zone; `on:` also takes `:=`
 * (the same) and a range `a..b`.
 */
const readUploaded =
  (name: 'after' | 'before' | 'on', op: SearchWordOperator): BuiltInReader =>
  (word, { timeZone }) => {
    const plain = word.op === ':' || (name === 'on' && word.op === '=');
    if (!plain) return Promise.resolve({ problem: 'wrong_value' });
    if (word.value.trim() === '') return Promise.resolve({ problem: 'missing_value' });
    const days = readDays(word.value, op);
    if (days === undefined) return Promise.resolve({ problem: 'wrong_value' });
    const moments = momentsOf(days, timeZone);
    return Promise.resolve({
      key: builtIn(name),
      value: { kind: 'dates', ...moments },
      condition: { on: 'uploaded', ...moments, not: false },
    });
  };

/**
 * `has:` (or, with `empty`, `no:`) and the key it asks about: `tag` (ignoring case, unquoted) or
 * a field's name (ignoring case); any other is `unknown_key`, guessed from `tag` and the fields'
 * names.
 */
const readFilled =
  (empty: boolean): BuiltInReader =>
  async (word, { names: lookUp }) => {
    if (word.op !== ':') return { problem: 'wrong_value' };
    const name = word.value.trim();
    if (name === '') return { problem: 'missing_value' };
    const key = builtIn(empty ? 'no' : 'has');
    if (!word.valueQuoted && name.toLowerCase() === 'tag') {
      return {
        key,
        value: { kind: 'filled', of: builtIn('tag') },
        condition: { on: 'tags', kind: 'filled', not: empty },
      };
    }
    const field = await lookUp.fieldNamed(name);
    if (field === undefined) {
      const names = ['tag', ...(await lookUp.fieldNames())];
      return { problem: 'unknown_key', guess: { item: 0, names } };
    }
    return {
      key,
      value: { kind: 'filled', of: fieldKey(field) },
      condition: {
        on: 'field',
        fieldId: field.id,
        match: { type: field.type, kind: 'filled' },
        not: empty,
      },
    };
  };

/** Each built-in key's reader. */
export const builtInReaders: Record<BuiltInKey, BuiltInReader> = {
  tag: readTags,
  type: readFileTypes,
  by: readUploaders,
  after: readUploaded('after', '>'),
  before: readUploaded('before', '<'),
  on: readUploaded('on', ':'),
  has: readFilled(false),
  no: readFilled(true),
};
