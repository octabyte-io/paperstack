// The note AI's "AI suggestions" section shows after a single tag accept or reject ("Added
// 'invoice'"), or after "Accept all" (its summary, with no Undo), floating at the bottom of the
// screen on dense glass like PaperStack's own toasts, with Undo and a × to close it; it closes by
// itself after 6 seconds. The SDK's `toast()` carries no button, so the section draws this one
// itself. Styled inline on the app's colour and glass variables, so light, dark and system mode
// (and Reduce transparency) follow, as the app's Tailwind build never sees this file.
import { Button, IconButton } from '@octabyte-io/paperstack-plugin-sdk/ui';
import { useEffect } from 'react';

import { cross, Icon } from './icon.js';
import type { UndoNote } from './use-decisions.js';

/** How long a note shows before it closes by itself, as PaperStack's own toasts. */
const closeAfterMs = 6000;

/** The note `note`, while there is one; `onClose` closes it. */
export function UndoNoteToast({
  note,
  onClose,
}: {
  note: UndoNote | undefined;
  onClose: () => void;
}) {
  useEffect(() => {
    if (note === undefined) return;
    const timer = setTimeout(onClose, closeAfterMs);
    return () => {
      clearTimeout(timer);
    };
  }, [note, onClose]);
  if (note === undefined) return null;
  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        left: '50%',
        bottom: '1.5rem',
        zIndex: 45,
        transform: 'translateX(-50%)',
        display: 'flex',
        alignItems: 'center',
        gap: '0.75rem',
        boxSizing: 'border-box',
        width: 'max-content',
        maxWidth: 'calc(100vw - 1.5rem)',
        padding: '0.5rem 0.5rem 0.5rem 1rem',
        border: '1px solid var(--glass-line)',
        borderRadius: '0.75rem',
        background: 'var(--glass-strong)',
        // The glass of the app's own floating panels: no blur with Reduce transparency.
        WebkitBackdropFilter: 'blur(var(--blur)) saturate(var(--sat))',
        backdropFilter: 'blur(var(--blur)) saturate(var(--sat))',
        boxShadow: 'var(--glass-shadow)',
        color: 'var(--ink)',
        fontSize: '0.875rem',
      }}
    >
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{note.text}</span>
      {note.undo !== undefined && (
        <Button size="sm" variant="ghost" onClick={() => void note.undo?.()}>
          Undo
        </Button>
      )}
      <IconButton size="sm" aria-label="Close" title="Close" onClick={onClose}>
        <Icon path={cross} size={12} />
      </IconButton>
    </div>
  );
}
