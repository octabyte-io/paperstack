import { runApiAction } from '@/components/api-action';
import {
  documentAccessOutcome,
  type DocumentAccessOutcome,
  type PersonAtLevel,
} from '@/document-access';
import type { FolderLevel } from '@/levels';

/** Reads who has access to document `id` (for someone with Manage access on it). */
export const readDocumentAccess = (id: string): Promise<DocumentAccessOutcome> =>
  runApiAction(
    (api) => api.GET('/api/v1/documents/{id}/access', { params: { path: { id } } }),
    documentAccessOutcome,
  );

/**
 * Limits document `id` to `people` (`limited: true`), or has it follow its folder again
 * (`limited: false`, which clears its list).
 */
export const setDocumentLimited = (
  id: string,
  limited: boolean,
  people: readonly PersonAtLevel[] = [],
): Promise<DocumentAccessOutcome> =>
  runApiAction(
    (api) =>
      api.PUT('/api/v1/documents/{id}/access/limited', {
        params: { path: { id } },
        body: limited
          ? { limited, people: people.map(({ user, level }) => ({ userId: user.id, level })) }
          : { limited },
      }),
    documentAccessOutcome,
  );

/** Names user `userId` on limited document `id` at `level`, or changes their level there. */
export const setDocumentLevel = (
  id: string,
  userId: string,
  level: FolderLevel,
): Promise<DocumentAccessOutcome> =>
  runApiAction(
    (api) =>
      api.PUT('/api/v1/documents/{id}/access/people/{userId}', {
        params: { path: { id, userId } },
        body: { level },
      }),
    documentAccessOutcome,
  );

/** Takes user `userId` off limited document `id`'s people with access. */
export const removeFromDocument = (id: string, userId: string): Promise<DocumentAccessOutcome> =>
  runApiAction(
    (api) =>
      api.DELETE('/api/v1/documents/{id}/access/people/{userId}', {
        params: { path: { id, userId } },
      }),
    documentAccessOutcome,
  );
