/** A list of `items` in words, as people say it, with `word` before the last one. */
const listWith =
  (word: string) =>
  (items: readonly string[]): string =>
    items.length <= 1
      ? items.join('')
      : `${items.slice(0, -1).join(', ')} ${word} ${String(items.at(-1))}`;

/** `items` in words, as people list them: "A", "A and B", "A, B and C". */
export const andList = listWith('and');

/** `items` as choices, as people list them: "A", "A or B", "A, B or C". */
export const orList = listWith('or');
