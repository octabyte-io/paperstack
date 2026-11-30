'use client';

import { Alert } from '@paperstack/ui/components/alert';
import type { ActionNote } from '@/action-note';

/** The note a panel action leaves under its button: nothing until there is one. */
export function ActionNoteAlert({ note }: { note: ActionNote | undefined }) {
  if (!note) return null;
  return (
    <Alert tone={note.tone} title={note.title}>
      {note.text}
    </Alert>
  );
}
