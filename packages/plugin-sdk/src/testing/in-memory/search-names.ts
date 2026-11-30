// How the test environment understands search words: by PaperStack's own document rules, the
// names typed (tags, fields, options, people) looked up in the world as the real api looks them up
// in its database.
import type { SearchNames, User } from '@paperstack/document-rules';

import type { World } from './world.js';

/** A name as names are stored: spaces trimmed and squeezed. */
const asStored = (name: string) => name.trim().replace(/\s+/gu, ' ');

const sameName = (stored: string, typed: string) => stored.toLowerCase() === typed.toLowerCase();

/** The lookups of search words in `world`'s organization. */
export function searchNamesOf(world: World): SearchNames {
  const people = () => [...world.people.values()];
  const options = (fieldId: string) => world.fieldById(fieldId)?.options ?? [];
  const named = (found: { id: string; name: string } | undefined) =>
    Promise.resolve(found && { id: found.id, name: found.name });
  return {
    tagNamed: (name) => named([...world.tags.values()].find((tag) => sameName(tag.name, name))),
    tagNames: () => Promise.resolve([...world.tags.values()].map((tag) => tag.name)),
    fieldNamed: (name) => {
      const field = world.fields.find((one) => sameName(one.name, asStored(name)));
      return Promise.resolve(field && { id: field.id, name: field.name, type: field.type });
    },
    fieldNames: () => Promise.resolve(world.fields.map((field) => field.name)),
    optionNamed: (fieldId, name) =>
      named(options(fieldId).find((option) => sameName(option.name, asStored(name)))),
    optionNames: (fieldId) => Promise.resolve(options(fieldId).map((option) => option.name)),
    usersMatching: (by, most) => {
      const found: User[] = people()
        .filter((person) =>
          'id' in by
            ? person.user.id === by.id
            : 'email' in by
              ? sameName(person.email, by.email)
              : sameName(person.user.name, by.name),
        )
        .map((person) => ({ id: person.user.id, name: person.user.name, email: person.email }))
        .toSorted((a, b) => (a.email.toLowerCase() < b.email.toLowerCase() ? -1 : 1));
      return Promise.resolve(found.slice(0, most));
    },
    userNames: (of) =>
      Promise.resolve(people().map((person) => (of === 'email' ? person.email : person.user.name))),
  };
}
