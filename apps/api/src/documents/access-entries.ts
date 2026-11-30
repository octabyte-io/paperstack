import type { NewAuditEntry } from '../audit/recorder.js';
import type { FolderLevel } from '../database/schema/index.js';

// The audit entries of changes to who has access to a single document: each points at the
// document, with the names the document and the people have at that moment, and sends
// `document.access_changed`, naming a person by user id only and never the list.

/** A document an entry points at, with its title now. */
interface NamedDocument {
  id: string;
  title: string;
}

/** Someone on a document's list, by name, with their level there. */
export interface ListedPerson {
  person: string;
  level: FolderLevel;
}

const subjectOf = ({ id, title }: NamedDocument) =>
  ({ kind: 'document', id, name: title }) as const;

/** A person an entry is about: their user id and their name now. */
interface NamedPerson {
  id: string;
  name: string;
}

/**
 * `document` limited (`limited`), starting a `person_added` for each of the `starting` people at
 * their level (see the ADR on knock-on changes sending one event per thing), so its own event never
 * carries the list; or made to follow its folder again, deleting the list `people` were on.
 */
export const limitedEntry = (
  document: NamedDocument,
  limited: boolean,
  people: readonly ListedPerson[],
  starting: readonly { person: NamedPerson; level: FolderLevel }[] = [],
): NewAuditEntry =>
  limited
    ? {
        activity: 'document.access_limited',
        subject: subjectOf(document),
        details: { people },
        event: { change: 'limited' },
        started: starting.map(({ person, level }) => personAdded(document, person, level)),
      }
    : {
        activity: 'document.access_followed',
        subject: subjectOf(document),
        details: { people },
        event: { change: 'followed' },
      };

/** `person` given access to `document` at `level`. */
export const personAdded = (
  document: NamedDocument,
  person: NamedPerson,
  level: FolderLevel,
): NewAuditEntry => ({
  activity: 'document.person_added',
  subject: subjectOf(document),
  details: { person: person.name, level },
  event: { change: 'person_added', userId: person.id, level: { from: null, to: level } },
});

/** `person`, already on `document`, moved from one level to another. */
export const levelChanged = (
  document: NamedDocument,
  { id, name }: NamedPerson,
  level: { from: FolderLevel; to: FolderLevel },
): NewAuditEntry => ({
  activity: 'document.level_changed',
  subject: subjectOf(document),
  details: { person: name, userId: id, level },
  event: { change: 'level_changed', userId: id, level },
});

/** `person` taken off `document`, where they had `level`. */
export const personRemoved = (
  document: NamedDocument,
  person: NamedPerson,
  level: FolderLevel,
): NewAuditEntry => ({
  activity: 'document.person_removed',
  subject: subjectOf(document),
  details: { person: person.name, level },
  event: { change: 'person_removed', userId: person.id, level: { from: level, to: null } },
});
