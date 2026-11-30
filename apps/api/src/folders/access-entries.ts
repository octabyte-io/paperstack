import type { NewAuditEntry } from '../audit/recorder.js';
import type { FolderLevel } from '../database/schema/index.js';

// The audit entries of changes to who has access to a folder: each points at the folder, with the
// names the folder and the person have at that moment, and sends `folder.access_changed`, naming
// the person by user id only.

/** A folder an entry points at, with its name now. */
interface NamedFolder {
  id: string;
  name: string;
}

/** A person an entry is about: their user id and their name now. */
interface NamedPerson {
  id: string;
  name: string;
}

const subjectOf = ({ id, name }: NamedFolder) => ({ kind: 'folder', id, name }) as const;

/** `folder` limited (`limited`) or opened again. */
export const limitedEntry = (folder: NamedFolder, limited: boolean): NewAuditEntry =>
  limited
    ? { activity: 'folder.limited', subject: subjectOf(folder), event: { change: 'limited' } }
    : { activity: 'folder.opened', subject: subjectOf(folder), event: { change: 'opened' } };

/** `person` given access to `folder` at `level`. */
export const personAdded = (
  folder: NamedFolder,
  person: NamedPerson,
  level: FolderLevel,
): NewAuditEntry => ({
  activity: 'folder.person_added',
  subject: subjectOf(folder),
  details: { person: person.name, level },
  event: { change: 'person_added', userId: person.id, level: { from: null, to: level } },
});

/** `person`, already named on `folder`, moved from one level to another. */
export const levelChanged = (
  folder: NamedFolder,
  { id, name }: NamedPerson,
  level: { from: FolderLevel; to: FolderLevel },
): NewAuditEntry => ({
  activity: 'folder.level_changed',
  subject: subjectOf(folder),
  details: { person: name, userId: id, level },
  event: { change: 'level_changed', userId: id, level },
});

/** `person` taken off `folder`'s people with access, where they had `level`. */
export const personRemoved = (
  folder: NamedFolder,
  person: NamedPerson,
  level: FolderLevel,
): NewAuditEntry => ({
  activity: 'folder.person_removed',
  subject: subjectOf(folder),
  details: { person: person.name },
  event: { change: 'person_removed', userId: person.id, level: { from: level, to: null } },
});
