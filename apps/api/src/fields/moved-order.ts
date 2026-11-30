/**
 * Ids in their order after moving `id` to sit directly above `before`, or to the end when `null`.
 * `before` naming `id` itself leaves the order as it is.
 */
export function movedOrder(order: string[], id: string, before: string | null): string[] {
  if (before === id) return order;
  const rest = order.filter((other) => other !== id);
  const at = before === null ? rest.length : rest.indexOf(before);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}
