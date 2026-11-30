// The people a folder's or a document's access can name: the organization's Members and Viewers.
// The Owner and Admins always hold every level everywhere, so naming one is refused.
import { Refusal } from './refusal.js';
import { byName } from './seen.js';
import { seesEverything } from './sight.js';
import { isId, type Person, type World } from './world.js';

/** The Members and Viewers of the organization, A to Z by name. */
export const membersOf = (world: World): Person[] =>
  [...world.people.values()]
    .filter((person) => !seesEverything(person.role))
    .toSorted((a, b) => byName(a.user, b.user));

/**
 * The person user `userId` is, when access may name them: `404 user_not_found` for a malformed id
 * or someone not in the organization, `409 always_every_level` for the Owner or an Admin.
 */
export function nameable(world: World, userId: string): Person {
  const person = isId(userId) ? world.people.get(userId.toLowerCase()) : undefined;
  if (!person) {
    throw new Refusal('user_not_found', 'This user does not exist or you cannot see them.');
  }
  if (seesEverything(person.role)) {
    throw new Refusal('always_every_level', 'The Owner and Admins always have every level.');
  }
  return person;
}

/** The `{ change, userId, level }` of an access event naming `person`, from one level to another. */
export const personChange = (
  change: 'person_added' | 'person_removed' | 'level_changed',
  person: Person,
  level: { readonly from: string | null; readonly to: string | null },
) => ({ change, userId: person.user.id, level });
