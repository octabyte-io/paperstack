// The organization's people, as the real api lists them: its users A to Z by name, its memberships
// oldest joined first, and its invites, each a page at a time with real cursors. Nobody is invited
// or deactivated in the test environment: those changes are made in PaperStack's own screens.
import { type Answer, createdCursor, cursorOf, pageOf } from './answer.js';
import { compare } from './seen.js';
import { isId, listCursor, type Person } from './world.js';

/** Where a page of the user list ends: the last user's name in lower case, and their id. */
interface UserPosition {
  name: string;
  id: string;
}

const userCursor = listCursor(
  (value): value is UserPosition =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).join(',') === 'name,id' &&
    typeof (value as UserPosition).name === 'string' &&
    typeof (value as UserPosition).id === 'string' &&
    isId((value as UserPosition).id),
);

const keyOf = (person: Person) => ({ name: person.user.name.toLowerCase(), id: person.user.id });

const byKey = (a: UserPosition, b: UserPosition) => compare(a.name, b.name) || compare(a.id, b.id);

const listUsers: Answer = ({ world, query }) => {
  const cursor = cursorOf(query, userCursor.read);
  const q = typeof query.q === 'string' ? query.q.toLowerCase() : '';
  const rows = [...world.people.values()]
    .filter((person) => person.user.name.toLowerCase().includes(q))
    .filter((person) => !cursor || byKey(keyOf(person), cursor) > 0)
    .toSorted((a, b) => byKey(keyOf(a), keyOf(b)));
  return {
    status: 200,
    body: pageOf(
      rows,
      query.limit as number,
      ({ user, email }) => ({ id: user.id, name: user.name, email, deactivated: false }),
      (last) => userCursor.encode(keyOf(last)),
    ),
  };
};

const listMemberships: Answer = ({ world, query }) => {
  const cursor = cursorOf(query, createdCursor.read);
  const position = (person: Person) => ({
    createdAt: person.joinedAt.exact,
    id: person.membershipId,
  });
  const byJoined = (a: Person, b: Person) =>
    compare(a.joinedAt.exact, b.joinedAt.exact) || compare(a.membershipId, b.membershipId);
  const rows = [...world.people.values()]
    .filter(
      (person) =>
        !cursor ||
        compare(person.joinedAt.exact, cursor.createdAt) > 0 ||
        (person.joinedAt.exact === cursor.createdAt && compare(person.membershipId, cursor.id) > 0),
    )
    .toSorted(byJoined);
  return {
    status: 200,
    body: pageOf(
      rows,
      query.limit as number,
      (person) => ({
        id: person.membershipId,
        userId: person.user.id,
        name: person.user.name,
        email: person.email,
        role: person.role,
        joinedAt: person.joinedAt.shown,
        lastSignedInAt: null,
        deactivatedAt: null,
      }),
      (last) => createdCursor.encode(position(last)),
    ),
  };
};

const listInvites: Answer = ({ query }) => {
  cursorOf(query, createdCursor.read);
  return { status: 200, body: { items: [], nextCursor: null } };
};

export const teamAnswers: Readonly<Record<string, Answer>> = {
  listUsers,
  listMemberships,
  listInvites,
};
