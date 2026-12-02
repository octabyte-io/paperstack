'use client';

import { runApiAction } from '@/components/api-action';
import { type MoveToTrashOutcome, moveToTrashOutcome } from '@/document-trash';

/** Asks the api to move the document `documentId` to the trash at once: what came of it. */
export const trashDocument = (documentId: string): Promise<MoveToTrashOutcome> =>
  runApiAction(
    (api) => api.DELETE('/api/v1/documents/{id}', { params: { path: { id: documentId } } }),
    moveToTrashOutcome,
  );
