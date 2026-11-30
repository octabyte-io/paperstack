import { HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { problemContent, ProblemException } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';
import type { Transaction } from '../database/database.js';
import { documentUserValues, memberships, users } from '../database/schema/index.js';

// A user field's value: a list of users, in the order they were added (see the ADR on user field
// values pointing at users and always being a list).

/** Most users one user field's value may hold. */
const userValueMax = 100;

/**
 * A user field's value as sent: user ids in the order to keep; empty clears it. Not checked as
 * uuids here: a malformed id answers 404 like an unknown one, so ids can't be probed.
 */
const UserIds = z
  .array(z.string())
  .max(userValueMax, `Send at most ${String(userValueMax)} users.`);

const UserId = z.uuid();

/** True when `id` has a user id's format (a uuid); anything else is answered as not found. */
export const isUserId = (id: string): boolean => UserId.safeParse(id).success;

/**
 * One answer for a user id that is malformed, unknown, another organization's or only invited, so
 * ids can't be probed.
 */
export const userNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'user_not_found',
    'This user does not exist or you cannot see them.',
  );

/**
 * One answer for user ids of a list filter that are malformed, unknown, another organization's or
 * only invited, listing every one.
 */
export const usersNotFound = (userIds: string[]) =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'user_not_found',
    'Some of these users do not exist or you cannot see them.',
    { members: { userIds } },
  );

/** Declares the `409` a user field's value may answer. */
export const UserDeactivatedResponse = () =>
  ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'A user newly added to a user field is deactivated (user_deactivated), carrying the user',
    content: problemContent,
  });

/** The `400` that refuses a user field's value, with its one message on `value`. */
const refused = (message: string) => validationFailed([{ field: 'value', message }]);

/**
 * Replaces the users in the user field `field` on document `documentId` (both locked by the caller)
 * with the user ids `value` lists, in that order; an empty list clears it, and anything but a list
 * of ids is refused. True when the stored list changed
 * (users added, removed, replaced or reordered). Only users not already stored are checked: they
 * must hold an active membership in `organizationId`.
 */
export async function saveUsers(
  tx: Transaction,
  organizationId: string,
  documentId: string,
  field: { id: string; allowMultiple: boolean },
  value: unknown,
): Promise<boolean> {
  const sent = UserIds.safeParse(value);
  if (!sent.success) {
    const [issue] = sent.error.issues;
    throw refused(issue?.code === 'too_big' ? issue.message : 'Must be a list of user ids.');
  }
  const userIds = sent.data.map((id) => id.toLowerCase());
  if (new Set(userIds).size < userIds.length) throw refused('The same user is in the list twice.');
  if (userIds.length > 1 && !field.allowMultiple) throw refused('This field takes only one user.');

  const inValue = and(
    eq(documentUserValues.documentId, documentId),
    eq(documentUserValues.fieldId, field.id),
  );
  const stored = await tx
    .select({ userId: documentUserValues.userId })
    .from(documentUserValues)
    .where(inValue)
    .orderBy(asc(documentUserValues.position));
  const storedIds = stored.map((row) => row.userId);
  if (storedIds.join() === userIds.join()) return false;

  await checkNewUsers(
    tx,
    organizationId,
    userIds.filter((id) => !storedIds.includes(id)),
  );
  await tx.delete(documentUserValues).where(inValue);
  if (userIds.length > 0) {
    await tx.insert(documentUserValues).values(
      userIds.map((userId, index) => ({
        documentId,
        fieldId: field.id,
        userId,
        position: index + 1,
      })),
    );
  }
  return true;
}

/**
 * Checks users newly added to a value, locking their memberships against being deactivated until
 * `tx` ends: anyone without a membership in the organization answers `404 user_not_found`, then
 * the first deactivated one sent answers `409 user_deactivated`, naming and carrying them.
 */
async function checkNewUsers(
  tx: Transaction,
  organizationId: string,
  userIds: string[],
): Promise<void> {
  if (userIds.length === 0) return;
  if (!userIds.every(isUserId)) throw userNotFound();
  const found = await tx
    .select({ id: users.id, name: users.name, deactivatedAt: memberships.deactivatedAt })
    .from(users)
    .innerJoin(
      memberships,
      and(eq(memberships.userId, users.id), eq(memberships.organizationId, organizationId)),
    )
    .where(inArray(users.id, userIds))
    .for('share', { of: memberships });
  if (found.length < userIds.length) throw userNotFound();
  const deactivated = userIds
    .map((id) => found.find((user) => user.id === id))
    .find((user) => user?.deactivatedAt);
  if (deactivated) {
    const { id, name } = deactivated;
    throw new ProblemException(
      HttpStatus.CONFLICT,
      'user_deactivated',
      `${name} is deactivated and can't be picked.`,
      { members: { user: { id, name, deactivated: true } } },
    );
  }
}
