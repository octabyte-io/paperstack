import type { RequestOrigin } from '../sessions/signed-in.js';
import type { AuditBy } from './recorder.js';

/** A user as account entries name them: who they are right now. */
interface Person {
  id: string;
  name: string;
  email: string;
}

/**
 * Entries by `person`, in organization `organizationId`'s log, from `origin`: for the public
 * endpoints (signing in, a reset link), where no signed-in caller says so.
 */
export const byPerson = (
  organizationId: string,
  person: Person,
  origin: RequestOrigin,
): AuditBy => ({
  organizationId,
  doer: { kind: 'person', userId: person.id, name: person.name, email: person.email },
  origin,
});

/** An entry's subject when it happened to a user (sign-ins, passwords): named as they are now. */
export const personSubject = (person: Pick<Person, 'id' | 'name'>) => ({
  kind: 'person' as const,
  id: person.id,
  name: person.name,
});
