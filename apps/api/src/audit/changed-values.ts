/** A value's `from` and `to`, as an entry's details hold a change. */
export interface Change<Value> {
  from: Value;
  to: Value;
}

/**
 * Each value of `after` that really changes the one in `before`, as `{ from, to }`: what an
 * `edited` entry's details hold. A value left out (`undefined`) or the same as before is no change.
 */
export function changedValues<Values extends Record<string, unknown>>(
  before: Values,
  after: { [Key in keyof Values]?: Values[Key] | undefined },
): { [Key in keyof Values]?: Change<Values[Key]> } {
  const was: Record<string, unknown> = before;
  return Object.fromEntries(
    Object.entries<unknown>(after).flatMap(([key, to]) =>
      to === undefined || to === was[key] ? [] : [[key, { from: was[key], to }]],
    ),
  ) as { [Key in keyof Values]?: Change<Values[Key]> };
}
