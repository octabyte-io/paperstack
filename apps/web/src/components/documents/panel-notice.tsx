'use client';

import { Toast } from '@paperstack/ui/components/toast';

/**
 * What follows the last change in the details panel: a note (undoable or not), or why it failed,
 * optionally with one thing to do about the failure (such as Try again).
 */
export type PanelNotice =
  | { kind: 'undo'; text: string; onUndo: () => void }
  | { kind: 'done'; text: string }
  | { kind: 'error'; message: string; action?: { label: string; onClick: () => void } };

/**
 * The toast after a change in the details panel (a tag removed, a value cleared): the note with
 * Undo (or without, when it can't be undone), or why the change failed, with its action button
 * when it has one. Nothing when there is no note. `noteKey` starts a fresh toast for a new note.
 */
export function PanelNoticeToast({
  note,
  noteKey,
  onClose,
}: {
  note: PanelNotice | undefined;
  noteKey?: string;
  onClose: () => void;
}) {
  if (!note) return null;
  if (note.kind === 'error') {
    return (
      <Toast tone="error" onClose={onClose} actions={note.action ? [note.action] : []}>
        {note.message}
      </Toast>
    );
  }
  return (
    <Toast
      key={noteKey}
      onClose={onClose}
      actions={note.kind === 'undo' ? [{ label: 'Undo', onClick: note.onUndo }] : []}
    >
      {note.text}
    </Toast>
  );
}
