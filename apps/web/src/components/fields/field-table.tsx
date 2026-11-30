'use client';

import { Button } from '@paperstack/ui/components/button';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { cn } from '@paperstack/ui/lib/cn';
import { Plus, SlidersHorizontal } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import {
  type Field,
  moveField,
  newFieldOffNote,
  setAllowMultiple,
  withChangedField,
  withCreatedField,
  withoutField,
} from '@/field-list';
import { LearnMore } from '@/components/learn-more';
import { learnMore } from '@/learn-more';
import { itemBefore, itemMove, withItemBefore } from '@/list-order';
import { DeleteFieldDialog } from './delete-field-dialog';
import { FieldRow, type FieldRowManage, fieldColumns } from './field-row';
import { NewFieldRow } from './new-field-row';

/** The calm state of an organization with no fields yet, with `action` to make the first. */
function NoFieldsYet({ action }: { action: ReactNode }) {
  return (
    <div className="flex flex-col items-center border-t border-line px-6 py-16 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-accent/10 text-accent">
        <SlidersHorizontal className="size-6" strokeWidth={1.75} />
      </span>
      <h2 className="mt-4 text-base font-semibold">No fields yet</h2>
      <p className="mt-1 max-w-sm text-sm text-ink-2">
        Fields are named blanks, like “Invoice Number” or “Amount”, that everyone fills in on
        documents.
      </p>
      <div className="mt-5">{action}</div>
    </div>
  );
}

/** The table's heading row. */
function FieldTableHead() {
  return (
    <div
      role="row"
      className={cn(
        fieldColumns,
        'border-b border-line px-4 py-2 text-xs font-medium text-ink-2 sm:px-5',
      )}
    >
      <span role="columnheader">
        <span className="sr-only">Order</span>
      </span>
      <span role="columnheader">Field</span>
      <span role="columnheader" className="hidden md:block">
        Type
      </span>
      <span role="columnheader" className="hidden md:block">
        Documents
      </span>
      <span role="columnheader">
        <span className="sr-only">Actions</span>
      </span>
    </div>
  );
}

/**
 * Settings › Fields: the organization's fields in its order, each with its type and how many
 * documents have a value for it. "New field" adds an editing row at the end; at the cap it is off,
 * with a note saying why. A field is renamed in its row, and moved one at a time by dragging its
 * grip or with Move up / Move down: the new order shows at once, and the row goes back with the
 * error if the save fails. A user field's ⋯ menu switches "Allow more than one person", saving at
 * once; a refusal shows in its row, the setting as it was. Delete in the ⋯ menu asks first, naming the values lost; a failed
 * delete keeps the row and shows why in it.
 */
export function FieldTable({ fields: loaded }: { fields: Field[] }) {
  const [fields, setFields] = useState(loaded);
  const [creating, setCreating] = useState(false);
  const [freshId, setFreshId] = useState<string>();
  const [renamingId, setRenamingId] = useState<string>();
  const [draggingId, setDraggingId] = useState<string>();
  const [deleting, setDeleting] = useState<Field>();
  const [notes, setNotes] = useState<Partial<Record<string, string>>>({});
  const offNote = newFieldOffNote(fields.length);

  const move = (id: string, to: number) => {
    const planned = itemMove(fields, id, to);
    if (!planned) return;
    const placeBefore = itemBefore(fields, id);
    setFields(planned.order);
    setNotes((shown) => ({ ...shown, [id]: undefined }));
    void moveField(id, planned.before).then((outcome) => {
      if (outcome.kind === 'saved') return;
      setFields((shown) => withItemBefore(shown, id, placeBefore));
      setNotes((shown) => ({ ...shown, [id]: outcome.note }));
    });
  };

  const manageOf = (field: Field, at: number): FieldRowManage => ({
    renaming: field.id === renamingId,
    onStartRename: () => {
      setRenamingId(field.id);
    },
    onRenamed: (renamed) => {
      setRenamingId(undefined);
      setFields((shown) => withChangedField(shown, renamed));
    },
    onStopRename: () => {
      setRenamingId(undefined);
    },
    onMoveUp:
      at === 0
        ? undefined
        : () => {
            move(field.id, at - 1);
          },
    onMoveDown:
      at === fields.length - 1
        ? undefined
        : () => {
            move(field.id, at + 1);
          },
    dragging: field.id === draggingId,
    onDragStart: () => {
      setDraggingId(field.id);
    },
    onDragEnd: () => {
      setDraggingId(undefined);
    },
    onDrop:
      draggingId === undefined
        ? undefined
        : () => {
            setDraggingId(undefined);
            move(draggingId, at);
          },
    onDelete: () => {
      setNotes((shown) => ({ ...shown, [field.id]: undefined }));
      setDeleting(field);
    },
    onAllowMultiple:
      field.type === 'user'
        ? (allowMultiple) => {
            setNotes((shown) => ({ ...shown, [field.id]: undefined }));
            void setAllowMultiple(field.id, allowMultiple).then((outcome) => {
              if (outcome.kind === 'saved')
                setFields((shown) => withChangedField(shown, outcome.field));
              else setNotes((shown) => ({ ...shown, [field.id]: outcome.note }));
            });
          }
        : undefined,
    note: notes[field.id],
  });

  const newField = (
    <Button
      variant="primary"
      disabled={offNote !== undefined}
      onClick={() => {
        setCreating(true);
      }}
    >
      <Plus /> New field
    </Button>
  );
  const noneYet = fields.length === 0 && !creating;

  return (
    <>
      <PageHeader
        trail={['Settings']}
        title="Fields"
        description={
          <>
            Named blanks every document gets, filled in from its details, in this order.{' '}
            <LearnMore target={learnMore.fields} />
          </>
        }
        actions={noneYet ? undefined : newField}
      />
      {noneYet ? (
        <NoFieldsYet action={newField} />
      ) : (
        <>
          {offNote && (
            <p className="border-t border-line px-5 py-2.5 text-xs text-ink-2">{offNote}</p>
          )}
          <div role="table" aria-label="Fields" className="border-t border-line text-sm">
            <FieldTableHead />
            {fields.map((field, at) => (
              <FieldRow
                key={field.id}
                field={field}
                fresh={field.id === freshId}
                manage={manageOf(field, at)}
              />
            ))}
            {creating && (
              <NewFieldRow
                onCancel={() => {
                  setCreating(false);
                }}
                onSaved={(field) => {
                  setCreating(false);
                  setFreshId(field.id);
                  setFields((shown) => withCreatedField(shown, field));
                }}
              />
            )}
          </div>
        </>
      )}
      <DeleteFieldDialog
        field={deleting}
        onClose={() => {
          setDeleting(undefined);
        }}
        onDeleted={(id) => {
          setFields((shown) => withoutField(shown, id));
        }}
        onFailed={(id, note) => {
          setNotes((shown) => ({ ...shown, [id]: note }));
        }}
      />
    </>
  );
}
