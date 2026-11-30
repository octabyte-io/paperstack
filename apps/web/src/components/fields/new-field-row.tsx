'use client';

import { Button } from '@paperstack/ui/components/button';
import { SegmentedControl } from '@paperstack/ui/components/segmented-control';
import { Switch } from '@paperstack/ui/components/switch';
import { LoaderCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { NameBox } from '@/components/name-box';
import { UserChip } from '@/components/named-user';
import { TagChip } from '@/components/tags/tag-chip';
import { createField, type Field, type FieldType, fieldPreviewName } from '@/field-list';
import { yesNoParts } from '@/field-values';
import { FieldTypeSwitch } from './field-type-switch';

/** The example users a user field's preview shows: one, or two when it allows several. */
const examplePeople = ['Sara Hill', 'Tom Reed'];

/**
 * The preview line's value: a user field's example chips, how chosen options look as chips for a
 * select (one) or multi-select (several) field, a yes/no field's switch on Not set, or the "+ Add"
 * of an empty field.
 */
function PreviewValue({ type, allowMultiple }: { type: FieldType; allowMultiple: boolean }) {
  if (type === 'select') return <TagChip name="Option" color="blue" />;
  if (type === 'multi_select') {
    return (
      <span className="flex gap-1">
        <TagChip name="Option 1" color="blue" />
        <TagChip name="Option 2" color="green" />
      </span>
    );
  }
  if (type === 'yes_no') return <SegmentedControl label="Yes/no" parts={yesNoParts} value={null} />;
  if (type !== 'user') return <span className="shrink-0 text-ink-3">+ Add</span>;
  return (
    <ul className="flex min-w-0 flex-wrap justify-end gap-1">
      {examplePeople.slice(0, allowMultiple ? 2 : 1).map((name) => (
        <li key={name} className="min-w-0">
          <UserChip user={{ id: name, name, deactivated: false }} />
        </li>
      ))}
    </ul>
  );
}

/**
 * The editing row at the end of the Fields table that makes a new field: a name box, the type
 * switch (with "Allow more than one person" for a user field) and a live preview of the line the
 * field adds to every document's details. Enter or "Add
 * field" saves, Esc or Cancel closes it; a refusal (a taken name, the 100-field cap) shows in the
 * row, and `onSaved` gets the field as saved.
 */
export function NewFieldRow({
  onSaved,
  onCancel,
}: {
  onSaved: (field: Field) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  const noteId = useId();

  const send = () => {
    if (busy) return;
    setBusy(true);
    void createField(name, type, allowMultiple).then((outcome) => {
      setBusy(false);
      if (outcome.kind === 'saved') onSaved(outcome.field);
      else setNote(outcome.note);
    });
  };

  return (
    <div role="row" className="border-b border-line bg-selected/60 px-4 py-3 sm:px-5">
      <div role="cell" className="flex flex-wrap items-center gap-2.5">
        <NameBox
          value={name}
          label="Field name"
          placeholder="Field name, like Invoice Number"
          noteId={note ? noteId : undefined}
          onChange={(typed) => {
            setName(typed);
            setNote(undefined);
          }}
          onSave={send}
          onCancel={onCancel}
          className="basis-56"
        />
        <FieldTypeSwitch value={type} onChange={setType} />
        {type === 'user' && (
          <Switch
            label="Allow more than one person"
            checked={allowMultiple}
            onChange={setAllowMultiple}
          />
        )}
        <div className="ml-auto flex gap-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" disabled={busy} focusableWhenDisabled onClick={send}>
            {busy && <LoaderCircle className="animate-spin" />}
            Add field
          </Button>
        </div>
      </div>
      {note && (
        <p id={noteId} role="alert" className="mt-1.5 text-xs text-danger">
          {note}
        </p>
      )}
      <div
        aria-label="Preview"
        className="mt-2.5 flex max-w-md items-center justify-between gap-4 rounded-ctl border border-line bg-surface px-3 py-1.5 text-sm"
      >
        <span className="truncate text-ink-2">{fieldPreviewName(name)}</span>
        <PreviewValue type={type} allowMultiple={allowMultiple} />
      </div>
      <p className="mt-1.5 text-xs text-ink-3">
        Every document gets it, empty until someone fills it in. Its type can&apos;t change later.
      </p>
    </div>
  );
}
