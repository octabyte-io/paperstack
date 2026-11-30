'use client';

import { Toast } from '@paperstack/ui/components/toast';
import { useCallback, useState } from 'react';
import { runApiAction } from '@/components/api-action';
import type { Document } from '@/document-list';
import { type MoveToTrashOutcome, restoreOutcome } from '@/document-trash';

type TrashToast =
  { kind: 'undo'; document: Document; busy: boolean } | { kind: 'error'; note: string };

/**
 * What the Documents page does after Move to trash: on success the panel closes (`closeDetails`, told which document),
 * the row leaves (`removed`) and a "Moved to trash · Undo" toast shows; Undo restores the document
 * and hands it to `restored` to put back in its old place. A failure shows as a red toast.
 */
export function useTrashUndo({
  closeDetails,
  removed,
  restored,
}: {
  closeDetails: (document: Document) => void;
  removed: (id: string) => void;
  restored: (document: Document) => void;
}) {
  const [toast, setToast] = useState<TrashToast>();
  const closeToast = useCallback(() => {
    setToast(undefined);
  }, []);

  const trashOutcome = (document: Document) => (outcome: MoveToTrashOutcome) => {
    if (outcome.kind === 'failed') {
      setToast({ kind: 'error', note: outcome.note });
      return;
    }
    closeDetails(document);
    removed(document.id);
    setToast(
      outcome.kind === 'trashed'
        ? { kind: 'undo', document, busy: false }
        : { kind: 'error', note: outcome.note },
    );
  };

  const undo = (document: Document) => {
    setToast({ kind: 'undo', document, busy: true });
    void runApiAction(
      (api) => api.POST('/api/v1/trash/{id}/restore', { params: { path: { id: document.id } } }),
      restoreOutcome,
    ).then((outcome) => {
      if (outcome.kind === 'restored') {
        restored(document);
        setToast(undefined);
      } else {
        setToast({ kind: 'error', note: outcome.note });
      }
    });
  };

  const view =
    toast?.kind === 'undo' ? (
      <Toast
        key={toast.document.id}
        onClose={closeToast}
        actions={[
          {
            label: 'Undo',
            busy: toast.busy,
            onClick: () => {
              undo(toast.document);
            },
          },
        ]}
      >
        Moved to trash
      </Toast>
    ) : toast?.kind === 'error' ? (
      <Toast tone="error" onClose={closeToast}>
        {toast.note}
      </Toast>
    ) : null;

  return { trashOutcome, toast: view };
}
