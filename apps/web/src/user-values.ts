import type { UserField, ValueUser } from './field-values';
import { tidyName } from './named-items';
import type { ListedUser } from './user-list';

/** A listed user as a user field's value holds them: the list only names active users. */
export const asValueUser = ({ id, name }: ListedUser): ValueUser => ({
  id,
  name,
  deactivated: false,
});

/** The users of `field` after `picked` is picked: a one-user field replaces its user, a many-user one adds them last. */
export const withPicked = (field: UserField, users: readonly ValueUser[], picked: ListedUser) =>
  field.allowMultiple ? [...users, asValueUser(picked)] : [asValueUser(picked)];

/** Whether `user` is among `users`, matched by id. */
export const includesUser = (users: readonly { id: string }[], user: { id: string }) =>
  users.some((each) => each.id === user.id);

/** One option of the picker's drop-down: a teammate, `me` when it is the signed-in user. */
export interface UserOption {
  user: ListedUser;
  me: boolean;
}

/**
 * The picker's options: `me` first (for an empty box, or when the user list `found` them for what
 * is `typed`), then the other teammates `found`, leaving out every user already `on` the field.
 */
export function userOptions(
  found: readonly ListedUser[],
  on: readonly ValueUser[],
  typed: string,
  me: ListedUser | undefined,
): UserOption[] {
  const free = found.filter((user) => !includesUser(on, user));
  const meFirst =
    me !== undefined &&
    !includesUser(on, me) &&
    (tidyName(typed) === '' || free.some((user) => user.id === me.id));
  return [
    ...(meFirst ? [{ user: me, me: true }] : []),
    ...free.filter((user) => user.id !== me?.id).map((user) => ({ user, me: false })),
  ];
}

/** What follows a change of a user field's users: its note, and whether Undo may send `before` back. */
export interface UsersNote {
  text: string;
  undoable: boolean;
}

/**
 * The note after `field` went from the users `before` to `after`: who was added, set or removed.
 * A deactivated user who left can't be added back, which it says instead of offering Undo.
 */
export function usersNote(
  field: UserField,
  before: readonly ValueUser[],
  after: readonly ValueUser[],
): UsersNote {
  const added = after.filter((user) => !includesUser(before, user));
  const left = before.filter((user) => !includesUser(after, user));
  const names = (users: readonly ValueUser[]) => users.map((user) => `'${user.name}'`).join(', ');
  const text =
    added.length === 0
      ? `Removed ${names(left)} from '${field.name}'`
      : field.allowMultiple
        ? `Added ${names(added)} to '${field.name}'`
        : `Set '${field.name}' to ${names(added)}`;
  const lost = left.filter((user) => user.deactivated);
  if (lost.length === 0) return { text, undoable: true };
  const who = lost.map((user) => user.name).join(', ');
  return { text: `${text}. ${who} can't be added back while deactivated.`, undoable: false };
}
