import { runApiAction } from '@/components/api-action';
import { accessOutcome, type AccessOutcome } from '@/folder-access';
import type { FolderLevel } from '@/levels';

/** Reads who has access to folder `id`. */
export const readAccess = (id: string): Promise<AccessOutcome> =>
  runApiAction(
    (api) => api.GET('/api/v1/folders/{id}/access', { params: { path: { id } } }),
    accessOutcome,
  );

/** Limits folder `id` to its people with access (`true`), or opens it again (`false`). */
export const setLimited = (id: string, limited: boolean): Promise<AccessOutcome> =>
  runApiAction(
    (api) =>
      api.PUT('/api/v1/folders/{id}/access/limited', {
        params: { path: { id } },
        body: { limited },
      }),
    accessOutcome,
  );

/** Names user `userId` on folder `id` at `level`, or changes their level there. */
export const setLevel = (id: string, userId: string, level: FolderLevel): Promise<AccessOutcome> =>
  runApiAction(
    (api) =>
      api.PUT('/api/v1/folders/{id}/access/people/{userId}', {
        params: { path: { id, userId } },
        body: { level },
      }),
    accessOutcome,
  );

/** Takes user `userId` off folder `id`'s people with access. */
export const removePerson = (id: string, userId: string): Promise<AccessOutcome> =>
  runApiAction(
    (api) =>
      api.DELETE('/api/v1/folders/{id}/access/people/{userId}', {
        params: { path: { id, userId } },
      }),
    accessOutcome,
  );
