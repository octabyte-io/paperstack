'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { Toast } from '@paperstack/ui/components/toast';
import { useCallback, useState } from 'react';
import { runApiAction } from '@/components/api-action';
import { deleteTagConfirm, deleteTagOutcome, type Tag } from '@/tag-list';

/**
 * Asks before deleting `tag` (open while there is one), saying how many documents lose it, then
 * deletes it: `onDeleted` gets its id, also when someone deleted it first. A failure shows why in a
 * toast. `onClose` closes the question either way.
 */
export function DeleteTagDialog({
  tag,
  onClose,
  onDeleted,
}: {
  tag: Tag | undefined;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const closeNote = useCallback(() => {
    setNote(undefined);
  }, []);
  const text = tag && deleteTagConfirm(tag);

  const confirm = () => {
    if (!tag) return;
    setBusy(true);
    void runApiAction(
      (api) => api.DELETE('/api/v1/tags/{id}', { params: { path: { id: tag.id } } }),
      deleteTagOutcome,
    ).then((outcome) => {
      setBusy(false);
      onClose();
      if (outcome.kind === 'deleted') onDeleted(tag.id);
      else setNote(outcome.note);
    });
  };

  return (
    <>
      <ConfirmDialog
        open={tag !== undefined}
        question={text?.question ?? ''}
        confirmLabel="Delete"
        busy={busy}
        danger
        onConfirm={confirm}
        onCancel={onClose}
      >
        {text?.description}
      </ConfirmDialog>
      {note && (
        <Toast tone="error" onClose={closeNote}>
          {note}
        </Toast>
      )}
    </>
  );
}
