/**
 * Checks that every one of `ids` is found, reading only the well-formed ones (`wellFormed`) with
 * `select` (which may also lock them), and answers the rows it read; any id not found, malformed
 * ones included, is thrown as `notFound(missing)`, listing every one in the order sent.
 */
export async function requireAll<Row extends { id: string }>(
  ids: readonly string[],
  wellFormed: (id: string) => boolean,
  select: (ids: string[]) => Promise<readonly Row[]>,
  notFound: (missing: string[]) => Error,
): Promise<readonly Row[]> {
  const valid = ids.filter(wellFormed);
  const rows = valid.length === 0 ? [] : await select(valid);
  const found = new Set(rows.map(({ id }) => id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length > 0) throw notFound(missing);
  return rows;
}
