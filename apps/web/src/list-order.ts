/** Anything kept in an order the organization sets, such as fields or a field's options. */
interface Ordered {
  id: string;
}

/** The list with item `id` directly above item `before`, or at the end when `null`. */
export function withItemBefore<T extends Ordered>(
  shown: T[],
  id: string,
  before: string | null,
): T[] {
  const moving = shown.find((item) => item.id === id);
  if (!moving || before === id) return shown;
  const rest = shown.filter((item) => item.id !== id);
  const at = before === null ? -1 : rest.findIndex((item) => item.id === before);
  return at === -1 ? [...rest, moving] : [...rest.slice(0, at), moving, ...rest.slice(at)];
}

/** Where an item sits: the id of the item just below it, or `null` when it is last. */
export function itemBefore(shown: Ordered[], id: string): string | null {
  const at = shown.findIndex((item) => item.id === id);
  return shown[at + 1]?.id ?? null;
}

/**
 * Moving item `id` to row `to` (counted from 0, as the list is now): the list as it then reads and
 * the `before` that puts it there, or `undefined` when it stays where it is.
 */
export function itemMove<T extends Ordered>(
  shown: T[],
  id: string,
  to: number,
): { order: T[]; before: string | null } | undefined {
  const from = shown.findIndex((item) => item.id === id);
  const moving = shown[from];
  if (!moving || to === from || to < 0 || to >= shown.length) return undefined;
  const rest = shown.filter((item) => item.id !== id);
  const order = [...rest.slice(0, to), moving, ...rest.slice(to)];
  return { order, before: itemBefore(order, id) };
}
