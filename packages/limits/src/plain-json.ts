/**
 * Where `value` (at `path`) stops being plain JSON, if it does: anything but text, finite
 * numbers, true or false, null, lists and plain objects. What a job's input and a call's answer
 * may hold, judged the same by the plugin runner and the SDK's test environment.
 */
export function notPlainAt(value: unknown, path: string): string | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? undefined : path;
  if (Array.isArray(value)) {
    for (const [index, each] of value.entries()) {
      const found = notPlainAt(each, `${path}[${String(index)}]`);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof value !== 'object') return path;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return path;
  for (const [key, each] of Object.entries(value)) {
    const found = notPlainAt(each, `${path}.${key}`);
    if (found) return found;
  }
  return undefined;
}
