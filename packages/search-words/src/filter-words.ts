import { addWord, cutWords, sameName } from './edit-words.js';
import { type KeyWord, readSearchWords, type SearchWord, valueText } from './search-words.js';

// Every rule a menu of built-in keys follows to read its ticks from the search words and to write
// a click back into them. They only match names against the choices a menu is handed: which names
// exist is the api's to say. Every rule keeps the rest of the text exactly as typed.

/** A built-in search key a menu ticks values of, in small letters as it writes it. */
export type MenuKey = 'tag' | AnyOfKey;

/** A key whose ticked values share one comma word meaning "any of" (`type:pdf,word`). */
type AnyOfKey = 'type' | 'by';

const isAnyOfKey = (key: MenuKey): key is AnyOfKey => key === 'type' || key === 'by';

/** What a menu shows for its key: what is ticked, and whether the key has other words. */
export interface Ticks<Ticked> {
  /** What the key's words tick: for a list, the choices in the order first written, each once. */
  ticked: Ticked;
  /** Whether the key has words the menu can't draw (shown only in the search box). */
  onlyInBox: boolean;
  /** Whether the key has any word at all (the menu offers its Clear). */
  holdsAny: boolean;
}

/**
 * Whether `word` is a word of `key`: the key typed bare in any case (a quoted key names a field),
 * or `has:`/`no:` on it, each maybe with a `-`.
 */
function isWordOf(word: SearchWord, key: MenuKey): word is KeyWord {
  if (word.kind !== 'key' || word.keyQuoted) return false;
  if (sameName(word.key, key)) return true;
  const asksFilled = sameName(word.key, 'has') || sameName(word.key, 'no');
  return asksFilled && !word.valueQuoted && sameName(word.value, key);
}

/**
 * The names a word of `key` ticks when it has exactly the shape the menu writes: not `-`, a plain
 * colon, closed, at least one value. A tag word ticks its one name (a quoted one may hold a comma,
 * never a comma list); a comma word (any of) every value it lists. Otherwise none.
 */
function drawnNames(word: KeyWord, key: MenuKey): string[] | undefined {
  const oneName = word.values.length === 1 && (word.valueQuoted || !word.value.includes(','));
  const shaped =
    sameName(word.key, key) &&
    !word.negated &&
    word.op === ':' &&
    word.unclosed === undefined &&
    word.values.length > 0 &&
    (isAnyOfKey(key) || oneName);
  return shaped ? word.values.map(({ text }) => text) : undefined;
}

/**
 * The ticks of the menu for `key` in the search words `text`, matched against the menu's own
 * `choices` by name, ignoring case. A word ticks nothing when the menu can't draw it: a `-` word,
 * another operator, a comma list on tags, `has:`/`no:`, or a name not in `choices`. A comma word
 * (any of, on `type` and `by`) ticks each of its values that is in `choices`.
 */
export function readTicks<Choice extends { name: string }>(
  text: string,
  key: MenuKey,
  choices: readonly Choice[],
): Ticks<Choice[]> {
  const words = readSearchWords(text).filter((word) => isWordOf(word, key));
  const ticked: Choice[] = [];
  let onlyInBox = false;
  for (const word of words) {
    for (const name of drawnNames(word, key) ?? [undefined]) {
      const choice =
        name === undefined ? undefined : choices.find((each) => sameName(each.name, name));
      if (!choice) onlyInBox = true;
      else if (!ticked.includes(choice)) ticked.push(choice);
    }
  }
  return { ticked, onlyInBox, holdsAny: words.length > 0 };
}

/** The first word of `key` in `text` the menu draws as a comma word, to tick more values into. */
function firstAnyOfWord(text: string, key: AnyOfKey): KeyWord | undefined {
  return readSearchWords(text).find(
    (word): word is KeyWord => isWordOf(word, key) && drawnNames(word, key) !== undefined,
  );
}

/**
 * The search words `text` with `name` ticked in the menu for `key`, the name as the menu shows it,
 * quoted when it needs to be. Tags repeat, one word each (all of): a new word at the end after one
 * space, the key in small letters. Types and people share one comma word (any of): the name joins
 * the end of the first one in place, or starts a new word at the end. Unchanged when it is ticked
 * already.
 */
export function tickValue(text: string, key: MenuKey, name: string): string {
  if (readTicks(text, key, [{ name }]).ticked.length > 0) return text;
  const joined = isAnyOfKey(key) ? firstAnyOfWord(text, key) : undefined;
  if (joined) return `${text.slice(0, joined.end)},${valueText(name)}${text.slice(joined.end)}`;
  return addWord(text, `${key}:${valueText(name)}`);
}

/**
 * The search words `text` with `name` unticked in the menu for `key`: every word ticking it cut
 * out wherever it sits; from a comma word only that value is taken (its other values kept as
 * typed), the whole word going with its last value. Words the menu can't draw stay.
 */
export function untickValue(text: string, key: MenuKey, name: string): string {
  const ticks = (value: string) => sameName(value, name);
  const left = readSearchWords(text)
    .filter((word): word is KeyWord => isWordOf(word, key))
    .reverse()
    .reduce((last, word) => {
      const drawn = drawnNames(word, key);
      if (drawn === undefined || !drawn.some(ticks) || drawn.every(ticks)) return last;
      const kept = word.values
        .filter((value) => !ticks(value.text))
        .map((value) => text.slice(value.start, value.end));
      return last.slice(0, word.valueStart) + kept.join(',') + last.slice(word.end);
    }, text);
  return cutWords(left, (word) => {
    if (!isWordOf(word, key)) return false;
    const drawn = drawnNames(word, key);
    return drawn !== undefined && drawn.every(ticks);
  });
}

/** The search words `text` with every word of `key` cut out, `-` words and undrawable ones too. */
export function clearKey(text: string, key: MenuKey): string {
  return cutWords(text, (word) => isWordOf(word, key));
}

/** The search words `text` with every key word cut out, its free words kept as typed. */
export function clearFilters(text: string): string {
  return cutWords(text, (word) => word.kind === 'key');
}

/** How many key words the search words `text` hold, for the key word cap. */
export function keyWordCount(text: string): number {
  return readSearchWords(text).filter((word) => word.kind === 'key').length;
}
