'use client';

import { Button } from '@paperstack/ui/components/button';
import { cn } from '@paperstack/ui/lib/cn';
import { LoaderCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { NameBox } from '@/components/name-box';
import { type TagColor, tagDotClasses } from '@/tag-colors';
import { ColorSwatches } from './color-swatches';

/**
 * An editing row of a table of colored names (tags, or a field's options): a name box and the 12
 * colors, starting on `start`, to make a new one or rename and recolor one. Enter or the save
 * button (`saveLabel`) calls `save`, Esc or Cancel closes it; `save` resolves with why it was
 * refused (such as a taken name), shown in the row, or with nothing once saved, when its caller
 * closes the row.
 */
export function TagEditorRow({
  start,
  saveLabel,
  nameLabel = 'Tag name',
  placeholder = 'Tag name, like Invoice',
  save,
  onCancel,
}: {
  start: { name: string; color: TagColor };
  saveLabel: string;
  /** The name box's accessible name. */
  nameLabel?: string;
  placeholder?: string;
  save: (name: string, color: TagColor) => Promise<string | undefined>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(start.name);
  const [color, setColor] = useState(start.color);
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  const noteId = useId();

  const send = () => {
    if (busy) return;
    setBusy(true);
    void save(name, color).then((refusal) => {
      setBusy(false);
      setNote(refusal);
    });
  };

  return (
    <div role="row" className="border-b border-line bg-selected/60 px-4 py-3 sm:px-5">
      <div role="cell" className="flex flex-wrap items-center gap-3">
        <span aria-hidden className={cn('size-3 shrink-0 rounded-full', tagDotClasses[color])} />
        <NameBox
          value={name}
          label={nameLabel}
          placeholder={placeholder}
          noteId={note ? noteId : undefined}
          onChange={(typed) => {
            setName(typed);
            setNote(undefined);
          }}
          onSave={send}
          onCancel={onCancel}
          className="basis-48"
        />
        <div className="flex gap-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" disabled={busy} focusableWhenDisabled onClick={send}>
            {busy && <LoaderCircle className="animate-spin" />}
            {saveLabel}
          </Button>
        </div>
      </div>
      {note && (
        <p id={noteId} role="alert" className="mt-1.5 pl-6 text-xs text-danger">
          {note}
        </p>
      )}
      <div className="mt-2.5 pl-6">
        <ColorSwatches value={color} onPick={setColor} />
      </div>
    </div>
  );
}
