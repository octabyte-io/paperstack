'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { cn } from '@paperstack/ui/lib/cn';
import Link from 'next/link';
import { useId, useState } from 'react';
import { NameBox } from '@/components/name-box';
import { TagEditorRow } from '@/components/tags/tag-editor-row';
import { type FieldOption, fieldTypeLabel, type OptionField } from '@/field-list';
import {
  addOption,
  changeOption,
  optionCountLabel,
  optionNow,
  removeOption,
  removeOptionConfirm,
} from '@/field-options';
import { itemBefore, itemMove, withItemBefore } from '@/list-order';
import { tagChanges } from '@/tag-list';
import { FieldOptionRow, type OptionRowManage, optionColumns } from './field-option-row';

/** Where the options page sits, as a path back to the Fields table: "Settings › Fields". */
function FieldsTrail() {
  return (
    <>
      Settings ›{' '}
      <Link href="/settings/fields" className="hover:text-ink hover:underline">
        Fields
      </Link>
    </>
  );
}

/** The options page of a field that isn't there (deleted, or not a select or multi-select field). */
export function NoSuchOptionField() {
  return (
    <>
      <PageHeader trail={<FieldsTrail />} title="Options" />
      <p className="border-t border-line px-5 py-8 text-center text-sm text-ink-2">
        This field doesn&apos;t exist or has no options.{' '}
        <Link href="/settings/fields" className="text-accent hover:underline">
          Back to Fields
        </Link>
      </p>
    </>
  );
}

/**
 * Settings › Fields › <field>: a select or multi-select field's options in its order, each as a
 * chip in its color with how many documents have it chosen. The "Add an option" box under them is
 * always there: Enter adds the typed option at the end (the api picks its color), clears the box and
 * keeps it ready for the next one; a refusal (a taken name, a blank or too long one, the 200-option
 * cap) shows under the box. Rename and Change color in an option's ⋯ menu open an editing row with
 * the name box and the 12 colors; a refusal shows in it. An option moves one place with ↑/↓ or
 * anywhere by dragging its grip: the new order shows at once, and the row goes back with the error
 * if the save fails. Remove in the ⋯ menu first counts the option's documents anew, so a choice
 * made since the page opened counts: an option no document has goes at once; one that documents
 * have first asks, naming how many. A failed remove puts the row back with the error.
 * Every change saves at once.
 */
export function FieldOptionsList({ field }: { field: OptionField }) {
  const [options, setOptions] = useState(field.options);
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [freshId, setFreshId] = useState<string>();
  const [editingId, setEditingId] = useState<string>();
  const [draggingId, setDraggingId] = useState<string>();
  const [notes, setNotes] = useState<Partial<Record<string, string>>>({});
  const [removing, setRemoving] = useState<FieldOption>();
  const noteId = useId();

  const move = (id: string, to: number) => {
    const planned = itemMove(options, id, to);
    if (!planned) return;
    const placeBefore = itemBefore(options, id);
    setOptions(planned.order);
    setNotes((shown) => ({ ...shown, [id]: undefined }));
    void changeOption(field.id, id, { before: planned.before }).then((outcome) => {
      if (outcome.kind === 'saved') return;
      setOptions((shown) => withItemBefore(shown, id, placeBefore));
      setNotes((shown) => ({ ...shown, [id]: outcome.note }));
    });
  };

  const remove = (option: FieldOption) => {
    const placeBefore = itemBefore(options, option.id);
    setOptions((shown) => shown.filter((item) => item.id !== option.id));
    void removeOption(field.id, option.id).then((outcome) => {
      if (outcome.kind === 'removed') return;
      setOptions((shown) => withItemBefore([...shown, option], option.id, placeBefore));
      setNotes((shown) => ({ ...shown, [option.id]: outcome.note }));
    });
  };

  const save = async (option: FieldOption, name: string, color: FieldOption['color']) => {
    const changes = tagChanges(option, name, color);
    if (changes) {
      const outcome = await changeOption(field.id, option.id, changes);
      if (outcome.kind === 'refused') return outcome.note;
      setOptions((shown) => shown.map((item) => (item.id === option.id ? outcome.option : item)));
    }
    setEditingId(undefined);
    return undefined;
  };

  const manageOf = (option: FieldOption, at: number): OptionRowManage => ({
    onEdit: () => {
      setEditingId(option.id);
    },
    onRemove: () => {
      setNotes((shown) => ({ ...shown, [option.id]: undefined }));
      void optionNow(field.id, option).then((now) => {
        if (!now || now.documentCount === 0) remove(option);
        else setRemoving({ ...option, documentCount: now.documentCount });
      });
    },
    onMoveUp:
      at === 0
        ? undefined
        : () => {
            move(option.id, at - 1);
          },
    onMoveDown:
      at === options.length - 1
        ? undefined
        : () => {
            move(option.id, at + 1);
          },
    dragging: option.id === draggingId,
    onDragStart: () => {
      setDraggingId(option.id);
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
    note: notes[option.id],
  });

  const send = () => {
    if (busy) return;
    setBusy(true);
    void addOption(field.id, typed).then((outcome) => {
      setBusy(false);
      if (outcome.kind === 'refused') {
        setNote(outcome.note);
        return;
      }
      setOptions((shown) => [...shown, outcome.option]);
      setFreshId(outcome.option.id);
      setTyped('');
    });
  };

  const removeText = removing && removeOptionConfirm(removing);

  return (
    <>
      <ConfirmDialog
        open={removing !== undefined}
        question={removeText?.question ?? ''}
        confirmLabel="Remove"
        danger
        onConfirm={() => {
          if (removing) remove(removing);
          setRemoving(undefined);
        }}
        onCancel={() => {
          setRemoving(undefined);
        }}
      >
        {removeText?.description}
      </ConfirmDialog>
      <PageHeader
        trail={<FieldsTrail />}
        title={field.name}
        description={`${fieldTypeLabel(field.type)} field · ${optionCountLabel(options.length)}, in the order documents list them.`}
      />
      <div role="table" aria-label="Options" className="border-t border-line text-sm">
        <div
          role="row"
          className={cn(
            optionColumns,
            'border-b border-line px-4 py-2 text-xs font-medium text-ink-2 sm:px-5',
          )}
        >
          <span role="columnheader">
            <span className="sr-only">Order</span>
          </span>
          <span role="columnheader">Option</span>
          <span role="columnheader">
            <span className="sr-only">Move</span>
          </span>
          <span role="columnheader" className="text-right md:text-left">
            Documents
          </span>
          <span role="columnheader">
            <span className="sr-only">Actions</span>
          </span>
        </div>
        {options.map((option, at) =>
          option.id === editingId ? (
            <TagEditorRow
              key={option.id}
              start={option}
              saveLabel="Save"
              nameLabel="Option name"
              placeholder="Option name, like Finance"
              save={(name, color) => save(option, name, color)}
              onCancel={() => {
                setEditingId(undefined);
              }}
            />
          ) : (
            <FieldOptionRow
              key={option.id}
              option={option}
              fresh={option.id === freshId}
              manage={manageOf(option, at)}
            />
          ),
        )}
      </div>
      {options.length === 0 && (
        <p className="px-5 pt-4 text-sm text-ink-2">
          {field.name} has no options yet. Add the first one below.
        </p>
      )}
      <div className="px-4 py-3 sm:px-5">
        <NameBox
          value={typed}
          label="Add an option"
          placeholder="Add an option, like Finance, and press Enter"
          noteId={note ? noteId : undefined}
          onChange={(value) => {
            setTyped(value);
            setNote(undefined);
          }}
          onSave={send}
          onCancel={() => {
            setTyped('');
            setNote(undefined);
          }}
          className="w-full max-w-md"
        />
        {note && (
          <p id={noteId} role="alert" className="mt-1.5 text-xs text-danger">
            {note}
          </p>
        )}
      </div>
    </>
  );
}
