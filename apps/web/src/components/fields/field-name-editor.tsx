'use client';

import { useId, useRef, useState } from 'react';
import { NameBox } from '@/components/name-box';
import { type Field, renameField } from '@/field-list';
import { tidyName } from '@/named-items';

/**
 * A field's name box, open in its row to rename it. Enter or clicking away saves, Esc cancels; an
 * unchanged name just closes it. A refusal (such as a taken name) shows under the box, which stays
 * open; `onSaved` gets the field as saved.
 */
export function FieldNameEditor({
  field,
  onSaved,
  onClose,
}: {
  field: Field;
  onSaved: (field: Field) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(field.name);
  const [note, setNote] = useState<string>();
  const noteId = useId();
  // Enter then the box losing focus, or Esc then the box going away, must act only once.
  const sending = useRef(false);
  const closed = useRef(false);

  const close = () => {
    closed.current = true;
    onClose();
  };

  const save = () => {
    if (sending.current || closed.current) return;
    if (tidyName(name) === field.name) {
      close();
      return;
    }
    sending.current = true;
    void renameField(field.id, name).then((outcome) => {
      sending.current = false;
      if (outcome.kind === 'saved') {
        closed.current = true;
        onSaved(outcome.field);
      } else {
        setNote(outcome.note);
      }
    });
  };

  return (
    <>
      <NameBox
        value={name}
        label="Field name"
        placeholder="Field name, like Invoice Number"
        noteId={note ? noteId : undefined}
        onChange={(typed) => {
          setName(typed);
          setNote(undefined);
        }}
        onSave={save}
        onCancel={close}
        onBlur={save}
        className="w-full"
      />
      {note && (
        <p id={noteId} role="alert" className="mt-1 text-xs text-danger">
          {note}
        </p>
      )}
    </>
  );
}
