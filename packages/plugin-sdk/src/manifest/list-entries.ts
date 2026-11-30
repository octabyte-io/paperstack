// What the manifest's lists (`settings`, `jobs`, `commands`, `calls`) share in how their entries
// are read and how their problems read.
import { z } from 'zod';
import { namePattern } from './rules.js';

/** A field `name` must be `what`; `"name" is missing` when it isn't there at all. */
export const mustBe =
  (name: string, what: string) =>
  (issue: { input?: unknown }): string =>
    issue.input === undefined ? `"${name}" is missing` : `"${name}" must be ${what}`;

/** The entry at `index` of `list`, as read. */
export const entryAt = (list: unknown, index: number): Record<string, unknown> | undefined => {
  const entry: unknown = Array.isArray(list) ? list[index] : undefined;
  return typeof entry === 'object' && entry !== null
    ? (entry as Record<string, unknown>)
    : undefined;
};

/** What the entry at `index` is called in a problem: by its key, or by its place with no key. */
export const entryName = (noun: string, entry: Record<string, unknown>, index: number): string =>
  typeof entry.key === 'string' ? `${noun} \`${entry.key}\`` : `${noun} ${String(index + 1)}`;

/** Text of `min` to `max` characters, saying so when it isn't. */
export const textOf = (name: string, max: number, what = `1 to ${String(max)} characters`) =>
  z
    .string({ error: mustBe(name, what) })
    .min(1, { error: `"${name}" must be ${what}` })
    .max(max, { error: `"${name}" must be ${what}` });

const keyMessage =
  '"key" must be 1 to 40 lowercase letters, digits and single dashes, starting with a letter';

export const key = (what: string) =>
  z
    .string({ error: mustBe('key', 'text') })
    .max(40, { error: keyMessage })
    .regex(new RegExp(namePattern, 'u'), { error: keyMessage })
    .describe(`The ${what}'s key, unique in the plugin: lowercase letters, digits and dashes.`);

/** A list of `entry`, at most `most` long when given, each key used once. */
export const keyedList = <Entry extends z.ZodType<{ key: string }>>(
  entry: Entry,
  noun: string,
  most?: number,
) => {
  const list = z.array(entry, { error: `"${noun}s" must be a list of ${noun}s` });
  return (
    most === undefined
      ? list
      : list.max(most, { error: `"${noun}s" may list at most ${String(most)} ${noun}s` })
  ).superRefine((entries, context) => {
    const keys = entries.map((each) => each.key);
    for (const [index, each] of keys.entries())
      if (keys.indexOf(each) < index)
        context.addIssue({
          code: 'custom',
          message: `"key" is used by an earlier ${noun}`,
          path: [index, 'key'],
        });
  });
};

/** The problems with `list`, read with `schema`, each naming its entry as `Noun`. */
export function listProblems(schema: z.ZodType, noun: string, list: unknown): string[] {
  const read = schema.safeParse(list);
  if (read.success) return [];
  return read.error.issues.flatMap((issue) => {
    const [index] = issue.path;
    if (typeof index !== 'number') return [issue.message];
    const entry = entryAt(list, index);
    if (entry === undefined) return [`${noun} ${String(index + 1)} must be an object`];
    const messages =
      issue.code === 'unrecognized_keys'
        ? issue.keys.map((each) => `"${each}" is not a property of a ${noun.toLowerCase()}`)
        : [issue.message];
    return messages.map((message) => `${entryName(noun, entry, index)}: ${message}`);
  });
}
