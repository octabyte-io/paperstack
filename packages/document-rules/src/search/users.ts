import { type KeyWord, quoted, valueText } from '@paperstack/search-words';
import { listedNames, type WordProblem } from './key-reading.js';
import { type Asker, findEach, uniqueById, type User } from './names.js';

// Who a user typed in search words is (`by:`, and people fields): `me`, a full email or a whole
// name, among the users with a membership in the organization, deactivated ones included.

/** Most users listed when a name matches several. */
const mostChoices = 5;

/**
 * Who a typed user is: the one user, several users (up to 5), `me` naming no user (a plugin's,
 * matching nothing), or nobody found.
 */
type UserFound =
  | { kind: 'one'; user: User }
  | { kind: 'several'; users: User[] }
  | { kind: 'no one behind me' }
  | { kind: 'none' };

/**
 * Who `typed` is among the users with a membership in the asker's organization (deactivated ones
 * included; a user with no membership, invited only, or of another organization is nobody): `me`
 * is the asker (no user for a plugin), text with an `@` a full email, anything else a whole name, each ignoring case. A
 * name several users have answers up to 5 of them, by email.
 */
async function userNamed({ names, userId }: Asker, typed: string): Promise<UserFound> {
  const isMe = typed.toLowerCase() === 'me';
  if (isMe && userId === null) return { kind: 'no one behind me' };
  const found = await names.usersMatching(
    isMe && userId !== null
      ? { id: userId }
      : typed.includes('@')
        ? { email: typed }
        : { name: typed },
    mostChoices,
  );
  const [first, second] = found;
  if (first === undefined) return { kind: 'none' };
  return second === undefined ? { kind: 'one', user: first } : { kind: 'several', users: found };
}

/**
 * The real names a user `typed` (and not found) is guessed from, among the users with a
 * membership in the organization (deactivated ones included): their emails when `typed` has an
 * `@`, else `me` and their whole names.
 */
async function userNames({ names }: Asker, typed: string): Promise<string[]> {
  const byEmail = typed.includes('@');
  const known = await names.userNames(byEmail ? 'email' : 'name');
  return byEmail ? known : ['me', ...known];
}

/** `word` written again with `values` (a comma list), keeping its `-`, its key and its `:`. */
function wordWithValues(word: KeyWord, values: readonly string[]): string {
  const key = word.keyQuoted ? quoted(word.key) : word.key;
  return `${word.negated ? '-' : ''}${key}:${values.map(valueText).join(',')}`;
}

/**
 * The users a key word names: one user (see `userNamed`), or a comma list of them (any of), plain
 * or `:=` alike (see `listedNames`). A user who isn't found is `unknown_value`; a name several
 * users have is `several_people`, its choices the whole word with that name swapped for each one's
 * email.
 */
export async function usersOf(
  word: KeyWord,
  asker: Asker,
): Promise<{ users: User[] } | WordProblem> {
  const typed = listedNames(word);
  if (!Array.isArray(typed)) return typed;
  const found = await findEach(
    typed,
    async (one) => {
      const user = await userNamed(asker, one);
      return user.kind === 'none' ? undefined : user;
    },
    (one) => userNames(asker, one),
  );
  if (!Array.isArray(found)) return found;
  const several = found.findIndex((one) => one.kind === 'several');
  const severalFound = found[several];
  if (severalFound?.kind === 'several') {
    const choices = severalFound.users.map((user) =>
      wordWithValues(word, typed.with(several, user.email)),
    );
    return { problem: 'several_people', choices };
  }
  return { users: uniqueById(found.flatMap((one) => (one.kind === 'one' ? [one.user] : []))) };
}
