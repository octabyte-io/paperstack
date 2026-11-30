'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { editorKey } from '@/named-items';

/**
 * The name box of an editing row (a tag's, a field's): focused when it opens, Enter calls `onSave`
 * and Esc `onCancel`; with `onBlur`, leaving the box calls it too. With `noteId`, it is marked wrong and described by the note under the row.
 */
export function NameBox({
  value,
  label,
  placeholder,
  noteId,
  onChange,
  onSave,
  onCancel,
  onBlur,
  className,
}: {
  value: string;
  label: string;
  placeholder: string;
  noteId: string | undefined;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
  onBlur?: () => void;
  className?: string;
}) {
  return (
    <input
      autoFocus
      value={value}
      aria-label={label}
      aria-invalid={noteId !== undefined}
      aria-describedby={noteId}
      placeholder={placeholder}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onBlur={onBlur}
      onKeyDown={(event) => {
        const does = editorKey(event.key);
        if (does) event.preventDefault();
        if (does === 'save') onSave();
        if (does === 'cancel') onCancel();
      }}
      className={cn(
        'h-8 min-w-0 flex-1 rounded-ctl border border-line bg-surface px-2.5 text-sm outline-none focus:ring-2 focus:ring-accent/50',
        className,
      )}
    />
  );
}
