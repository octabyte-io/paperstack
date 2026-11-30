// How search words write a range: `a..b`, both ends kept, `*` for an open end (`100..*`,
// `*..2024-03`), shared by numbers and dates.

/** A range's ends, `null` for an open one. */
export interface RangeEnds<End> {
  from: End | null;
  to: End | null;
}

/**
 * The ends of `value` read as a range `a..b` by `readEnd`, `*` for an open end; `'none'` when
 * `value` holds no `..`, and `undefined` when it isn't a range: more than one `..`, an end
 * `readEnd` doesn't read, or both ends open.
 */
export function readRange<End>(
  value: string,
  readEnd: (text: string) => End | undefined,
): RangeEnds<End> | 'none' | undefined {
  const ends = value.split('..');
  if (ends.length === 1) return 'none';
  const [fromText, toText] = ends;
  if (ends.length > 2 || fromText === undefined || toText === undefined) return undefined;
  const end = (text: string) => (text.trim() === '*' ? null : readEnd(text));
  const from = end(fromText);
  const to = end(toText);
  if (from === undefined || to === undefined || (from === null && to === null)) return undefined;
  return { from, to };
}
