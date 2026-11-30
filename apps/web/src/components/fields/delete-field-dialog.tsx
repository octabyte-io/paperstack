'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { useState } from 'react';
import { runApiAction } from '@/components/api-action';
import { deleteFieldConfirm, deleteFieldOutcome, type Field } from '@/field-list';

/**
 * Asks before deleting `field` (open while there is one), naming the values lost on its button,
 * then deletes it: `onDeleted` gets its id, also when someone deleted it first, and `onFailed` why
 * it wasn't. `onClose` closes the question either way.
 */
export function DeleteFieldDialog({
  field,
  onClose,
  onDeleted,
  onFailed,
}: {
  field: Field | undefined;
  onClose: () => void;
  onDeleted: (id: string) => void;
  onFailed: (id: string, note: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const text = field && deleteFieldConfirm(field);

  const confirm = () => {
    if (!field) return;
    setBusy(true);
    void runApiAction(
      (api) => api.DELETE('/api/v1/fields/{id}', { params: { path: { id: field.id } } }),
      deleteFieldOutcome,
    ).then((outcome) => {
      setBusy(false);
      onClose();
      if (outcome.kind === 'deleted') onDeleted(field.id);
      else onFailed(field.id, outcome.note);
    });
  };

  return (
    <ConfirmDialog
      open={field !== undefined}
      question={text?.question ?? ''}
      confirmLabel={text?.confirmLabel ?? 'Delete field'}
      busy={busy}
      danger
      onConfirm={confirm}
      onCancel={onClose}
    >
      {text?.description}
    </ConfirmDialog>
  );
}
