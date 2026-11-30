// What the search words language fixes besides how words are read: the keys the api reads itself,
// and how many words of each kind a search takes.

/** The search keys the api reads itself, never as a field's name unless the key is quoted. */
export const builtInKeys = ['tag', 'type', 'by', 'after', 'before', 'on', 'has', 'no'] as const;

/** One of the {@link builtInKeys}. */
export type BuiltInKey = (typeof builtInKeys)[number];

/** Whether `key`, typed bare, is a built-in key (in any case). */
export const isBuiltInKey = (key: string): boolean =>
  (builtInKeys as readonly string[]).includes(key.toLowerCase());

/** The most free words a search takes. */
export const freeWordsMost = 20;

/** The most key words a search takes (every key word, `-` words and comma lists each counting once). */
export const keyWordsMost = 10;

/** The most field words a search takes: words on a quoted key or a key that isn't built in. */
export const fieldWordsMost = 5;
