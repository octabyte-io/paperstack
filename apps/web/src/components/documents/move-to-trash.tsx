'use client';

import { InlineConfirm } from '@paperstack/ui/components/inline-confirm';
import { Trash2 } from 'lucide-react';
import { runApiAction, useApiAction } from '@/components/api-action';
import { type MoveToTrashOutcome, moveToTrashConfirm, moveToTrashOutcome } from '@/document-trash';

/** Asks the api to move the document `documentId` to the trash at once: what came of it. */
export const trashDocument = (documentId: string): Promise<MoveToTrashOutcome> =>
  runApiAction(
    (api) => api.DELETE('/api/v1/documents/{id}', { params: { path: { id: documentId } } }),
    moveToTrashOutcome,
  );

/**
 * Move to trash, at the bottom of the details panel, with its red in-panel "are you sure". Hands
 * what came of it to `onOutcome`.
 */
export function MoveToTrash({
  documentId,
  onOutcome,
}: {
  documentId: string;
  onOutcome: (outcome: MoveToTrashOutcome) => void;
}) {
  const words = moveToTrashConfirm;
  const { busy, run } = useApiAction(
    (api) => api.DELETE('/api/v1/documents/{id}', { params: { path: { id: documentId } } }),
    moveToTrashOutcome,
    onOutcome,
  );

  return (
    <div className="mt-4 border-t border-line pt-4">
      <InlineConfirm
        label={words.ask}
        icon={<Trash2 aria-hidden />}
        question={words.question}
        confirmLabel={words.confirm}
        backLabel={words.back}
        busy={busy}
        danger
        onConfirm={run}
      />
    </div>
  );
}
