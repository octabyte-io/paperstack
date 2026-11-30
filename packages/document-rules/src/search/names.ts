// Looking up the names typed in search words (tags, fields, options, people) in the asker's
// organization: whoever reads the words gives the lookups (the api from its database, the plugin
// SDK's test environment from its own memory), one name at a time ignoring case, and every name
// there is, to guess from when one isn't found.
import type { SearchField, WordProblem } from './key-reading.js';

/** A tag, or a select field's option, as search words echo it. */
interface Named {
  id: string;
  name: string;
}

/** A user as search words echo them. */
export interface User {
  id: string;
  name: string;
  email: string;
}

/** The lookups reading search words needs, each in the asker's organization. */
export interface SearchNames {
  /** The tag called `name`, ignoring case, if there is one. */
  tagNamed(name: string): Promise<Named | undefined>;
  /** Every tag's name. */
  tagNames(): Promise<string[]>;
  /**
   * The field called `name` (spaces trimmed and squeezed, as names are stored), ignoring case but
   * not accents, if there is one.
   */
  fieldNamed(name: string): Promise<SearchField | undefined>;
  /** Every field's name. */
  fieldNames(): Promise<string[]>;
  /** The option of field `fieldId` called `name` (trimmed and squeezed), ignoring case. */
  optionNamed(fieldId: string, name: string): Promise<Named | undefined>;
  /** The names of field `fieldId`'s options, in their order. */
  optionNames(fieldId: string): Promise<string[]>;
  /**
   * Up to `most` users with a membership in the organization (deactivated ones included) with the
   * id, the email or the whole name given, the last two ignoring case, by email ignoring case.
   */
  usersMatching(
    by: { id: string } | { email: string } | { name: string },
    most: number,
  ): Promise<User[]>;
  /** Every such user's email or whole name. */
  userNames(of: 'email' | 'name'): Promise<string[]>;
}

/**
 * Who reads search words: the lookups in their organization, their user (for `me`; none for a
 * plugin, whose `me` names nobody), and the IANA zone days are judged in.
 */
export interface Asker {
  names: SearchNames;
  userId: string | null;
  timeZone: string;
}

/**
 * What each of `names` (a key word's values) is, found by `find`; the first not found is
 * `unknown_value`, guessed from the real names `known` gives for it.
 */
export async function findEach<Found>(
  names: readonly string[],
  find: (name: string) => Found | undefined | PromiseLike<Found | undefined>,
  known: (name: string) => readonly string[] | PromiseLike<readonly string[]>,
): Promise<Found[] | WordProblem> {
  const found = await Promise.all(names.map(async (name) => find(name)));
  const item = found.indexOf(undefined);
  if (item >= 0) {
    return { problem: 'unknown_value', guess: { item, names: await known(names[item] ?? '') } };
  }
  return found.filter((one) => one !== undefined);
}

/** `all` with each id once, in order. */
export const uniqueById = <Item extends { id: string }>(all: readonly Item[]): Item[] => [
  ...new Map(all.map((item) => [item.id, item])).values(),
];
