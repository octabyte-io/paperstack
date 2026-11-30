import { type KeyWord, readSearchWords, valuesOf, valueText } from '@paperstack/search-words';
import type { components } from '@/lib/api/schema.gen';

// What the Results page says about each search word the api didn't understand (its
// `search_words_not_understood` problems): the one place the web words them, from each problem's
// kind, the key it was read as (the api's to find) and the key and value typed.

/** One search word the api didn't understand, as its `400 search_words_not_understood` lists it. */
export type SearchWordProblem = components['schemas']['SearchWordProblem'];

/** What the page says about a word not understood: a sentence, and maybe a line of advice. */
export interface ProblemText {
  sentence: string;
  aside?: string;
}

/** The key a word was read as: a built-in key, or a field. */
type SearchKey = components['schemas']['SearchKey'];

/** A built-in key's name. */
type BuiltInKey = Extract<SearchKey, { kind: 'builtin' }>['name'];

/** What each built-in key reads, for `builtin_key_wins`: "type: is the file type". */
const builtInMeanings: Record<BuiltInKey, string> = {
  tag: 'a tag',
  type: 'the file type',
  by: 'who uploaded the document',
  after: 'the uploaded date',
  before: 'the uploaded date',
  on: 'the uploaded date',
  has: 'whether a value is set',
  no: 'whether a value is empty',
};

/** How dates are written, with a range where the key takes one. */
const datesText = (range: boolean) =>
  `Write dates as 2024-01-15, 2024-01 or 2024${range ? ', and a range as 2024-01..2024-03' : ''}.`;

/** `“a”`, `“a”, “b”`: names typed, in quotes. */
const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(', ');

/** The key as typed, quotes put back when it was quoted: `customer`, `"Invoice Number"`. */
const keyText = (word: KeyWord) => (word.keyQuoted ? `"${word.key}"` : word.key);

/** What a built-in key takes, with one example: "tag: takes a tag’s name, like tag:paid." */
function builtInTakesText(name: BuiltInKey, key: string): string {
  switch (name) {
    case 'after':
    case 'before':
      return datesText(false);
    case 'on':
      return datesText(true);
    case 'tag':
      return `${key}: takes a tag’s name, like ${key}:paid.`;
    case 'type':
      return `${key}: takes a file type, like ${key}:pdf.`;
    case 'by':
      return `${key}: takes me, an email or a whole name, like ${key}:me.`;
    case 'has':
    case 'no':
      return `${key}: takes tag or a field’s name, like ${key}:tag.`;
  }
}

/**
 * What the key `problem` was read as takes, with one example: "Amount takes a number, like
 * amount:>500 or amount:100..500."
 */
function takesText(word: KeyWord, problem: SearchWordProblem): string {
  const key = keyText(word);
  const read = problem.key;
  if (read === undefined) return `${key}: doesn’t take this value.`;
  if (read.kind === 'builtin') return builtInTakesText(read.name, key);
  const { name } = read;
  switch (read.type) {
    case 'number':
      return `${name} takes a number, like ${key}:>500 or ${key}:100..500.`;
    case 'date':
    case 'date_time':
      return datesText(true);
    case 'yes_no':
      return `${name} takes yes or no, like ${key}:yes.`;
    case 'user':
      return `${name} takes me, an email or a whole name, like ${key}:me.`;
    case 'select':
    case 'multi_select': {
      const { example } = problem;
      return `${name} takes an option’s name${example === undefined ? '' : `, like ${key}:${valueText(example)}`}.`;
    }
    case 'text':
    case 'link':
      return `${name} takes text, like ${key}:acme or ${key}:=acme.`;
  }
}

/** What the values of the key `read` name, for `unknown_value`: "tag", "option of Status". */
function namedText(word: KeyWord, read: SearchKey | undefined): { one: string; a: string } {
  const person = { one: 'person', a: 'a person here' };
  if (read?.kind === 'builtin') {
    if (read.name === 'tag') return { one: 'tag', a: 'a tag' };
    if (read.name === 'type') return { one: 'file type', a: 'a file type' };
    if (read.name === 'by') return person;
  }
  if (read?.kind === 'field' && read.type === 'user') return person;
  const of = read?.kind === 'field' ? read.name : word.key;
  return { one: `option of ${of}`, a: `an option of ${of}` };
}

/** "No tag called “xyz”." for one name; for a list, that one of them is unknown. */
function unknownValueText(word: KeyWord, read: SearchKey | undefined): string {
  const names = valuesOf(word);
  const { one, a } = namedText(word, read);
  const sentence =
    names.length === 1
      ? `No ${one} called ${quoted(names)}.`
      : `At least one of ${quoted(names)} isn’t ${a}.`;
  return read?.kind === 'builtin' && read.name === 'type'
    ? `${sentence} Try pdf, word, excel, jpg, png or image.`
    : sentence;
}

/** How many words a search takes, for `too_many_words`: "Use at most 10 key words; you have 12." */
function tooManyText({ cap }: SearchWordProblem): string {
  if (cap === undefined) return 'Use fewer words.';
  const words = { free: 'words', key: 'key words', field: 'field words' }[cap.words];
  return `Use at most ${String(cap.most)} ${words}; you have ${String(cap.count)}.`;
}

/** What the Results page says about `problem`, a search word the api didn't understand. */
export function problemText(problem: SearchWordProblem): ProblemText {
  if (problem.kind === 'too_many_words') return { sentence: tooManyText(problem) };
  const [word] = readSearchWords(problem.word);
  if (word?.kind !== 'key') return { sentence: `“${problem.word}” wasn’t understood.` };
  const key = keyText(word);
  const read = problem.key;
  switch (problem.kind) {
    case 'unknown_key':
      // Only has: and no: are read as a key with an unknown key: the one after their colon.
      return read?.kind === 'builtin'
        ? { sentence: `There’s no search key or field called “${word.value}”.` }
        : {
            sentence: `There’s no search key or field called “${word.key}”.`,
            aside: 'To search for the text itself, put it in quotes.',
          };
    case 'unknown_value':
      return { sentence: unknownValueText(word, read) };
    case 'wrong_value':
      return { sentence: takesText(word, problem) };
    case 'missing_value':
      return { sentence: `Write a value after ${key}:` };
    case 'several_people':
      return { sentence: `Several people are called ${quoted(valuesOf(word))}. Pick one:` };
    case 'builtin_key_wins': {
      const meaning = read?.kind === 'builtin' ? builtInMeanings[read.name] : 'built in';
      const write = problem.suggestion ?? `"${word.key}":${word.value}`;
      return { sentence: `${key}: is ${meaning}; for your field write ${write}` };
    }
  }
}
