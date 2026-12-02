'use client';

import { Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type PanelNotice, PanelNoticeToast } from '@/components/documents/panel-notice';
import { DateValueLine } from '@/components/documents/date-value-line';
import { FieldValueLine, type OpenBox } from '@/components/documents/field-value-line';
import { MultiSelectValueLine } from '@/components/documents/multi-select-value-line';
import { SelectValueLine } from '@/components/documents/select-value-line';
import { UserValueLine } from '@/components/documents/user-value-line';
import { YesNoValueLine } from '@/components/documents/yes-no-value-line';
import { usePhone } from '@/components/use-phone';
import type { Document } from '@/document-list';
import type { Field } from '@/field-list';
import {
  clearedNote,
  fieldGoneText,
  fieldLines,
  listFields,
  optionGoneText,
  readValue,
  saveValue,
  pickedNote,
  showValue,
  saveOption,
  typingProblem,
  type BoxField,
  type ValueOutcome,
  type UserField,
  type ValueUser,
} from '@/field-values';
import type { ListedUser } from '@/user-list';
import { usersNote } from '@/user-values';

/** How long the "Saved" tick shows after a value is saved. */
const tickForMs = 1500;

/**
 * A value as the card changes it: typed text, a yes/no answer, a user field's users, or `null` to
 * clear it.
 */
type ChangedValue = string | boolean | readonly ValueUser[] | null;

/** A change as the card sends it: a field's whole value, or one option of a multi-select ticked or not. */
type Change = { value: ChangedValue } | { optionId: string; chosen: boolean };

/** A change being saved, shown at once on its line, told apart from the others by its `key`. */
type PendingValue = Change & { key: number; fieldId: string };

/**
 * What follows the last save: a note, with Undo when the change can be put back, or why a save
 * failed. `key` tells one save's note from the next.
 */
type ValueNote = PanelNotice & { key?: number };

/**
 * The organization's fields, loaded each time the panel opens a document, and again on `reload`
 * (keeping the list shown until the new one comes).
 */
function useFieldList(documentId: string) {
  const [fields, setFields] = useState<Field[] | 'loading' | { failed: string }>('loading');
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    let current = true;
    void listFields().then((listed) => {
      if (current)
        setFields((shown) => (Array.isArray(listed) || !Array.isArray(shown) ? listed : shown));
    });
    return () => {
      current = false;
    };
  }, [documentId, loads]);
  const drop = (id: string) => {
    setFields((shown) => (Array.isArray(shown) ? shown.filter((field) => field.id !== id) : shown));
  };
  const reload = () => {
    setLoads((count) => count + 1);
  };
  return { fields, drop, reload };
}

/**
 * The value changes made on `document`: each shows at once and is saved with one call; the saved
 * document goes to `onSaved`, so the panel shows it as the api answered (with colleagues' values).
 * A cleared value, or one set from a pick (`setText`), gets a note with Undo; a failed save goes
 * back and says why, a field deleted meanwhile is dropped (`drop`), and an option removed meanwhile
 * has the fields listed again (`reload`).
 */
function useValueChanges(
  document: Document,
  onSaved: (document: Document) => void,
  { drop, reload }: { drop: (fieldId: string) => void; reload: () => void },
) {
  const [pending, setPending] = useState<PendingValue[]>([]);
  const lastKey = useRef(0);
  // The newest change whose answer is shown.
  const shownKey = useRef(0);
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState<ValueNote | undefined>();

  /**
   * Shows `shown` of `field` at once and saves it with `save`; once saved, `noted` gives the note to
   * show. An answer arriving after a newer change's is not shown over it.
   */
  const send = (
    field: Field,
    shown: Change,
    save: () => Promise<ValueOutcome>,
    noted: () => PanelNotice | undefined,
  ) => {
    lastKey.current += 1;
    const key = lastKey.current;
    setPending((now) => [...now, { ...shown, key, fieldId: field.id }]);
    setNote(undefined);
    void save().then((outcome) => {
      setPending((now) => now.filter((each) => each.key !== key));
      if (outcome.kind === 'saved') {
        if (key > shownKey.current) {
          shownKey.current = key;
          onSaved(outcome.document);
        }
        setSaved(true);
        const shown = noted();
        if (shown) setNote({ ...shown, key });
        return;
      }
      setSaved(false);
      if (outcome.kind === 'fieldGone') {
        drop(field.id);
        setNote({ kind: 'error', message: fieldGoneText });
      } else if (outcome.kind === 'optionGone') {
        reload();
        setNote({ kind: 'error', message: optionGoneText });
      } else setNote({ kind: 'error', message: outcome.message });
    });
  };
  /**
   * Saves `value` of `field` (`null` clears it); `old` is the value it had, for the Undo of a clear
   * or, when the change says what it did (`setText`), of a set. An Undo itself passes no `old`.
   */
  const change = (
    field: Field,
    value: string | boolean | null,
    old: string | boolean | undefined,
    setText?: string,
  ) => {
    const undo = (text: string): PanelNotice => ({
      kind: 'undo',
      text,
      onUndo: () => {
        change(field, old ?? null, undefined);
      },
    });
    const save = () => saveValue(document.id, field, value);
    send(field, { value }, save, () => {
      if (value === null && old !== undefined) return undo(clearedNote(field));
      return value !== null && setText !== undefined ? undo(setText) : undefined;
    });
  };
  /**
   * Sets `field` to the users `after` (clearing it when none), from `before`; the note says what
   * changed, with Undo when `before` can be sent back. `noted` false (an Undo) shows no note.
   */
  const changeUsers = (
    field: UserField,
    before: readonly ValueUser[],
    after: readonly ValueUser[],
    noted = true,
  ) => {
    const { text, undoable } = usersNote(field, before, after);
    const value = after.length === 0 ? null : after;
    const save = () => saveValue(document.id, field, value && value.map((user) => user.id));
    send(field, { value }, save, () => {
      if (!noted) return undefined;
      if (!undoable) return { kind: 'done', text };
      return {
        kind: 'undo',
        text,
        onUndo: () => {
          changeUsers(field, after, before, false);
        },
      };
    });
  };

  /** Adds (`chosen`) or removes one option of multi-select field `field`, with no note. */
  const tick = (field: Field, optionId: string, chosen: boolean) => {
    const save = () => saveOption(document.id, field, optionId, chosen);
    send(field, { optionId, chosen }, save, () => undefined);
  };
  /** Clears every option of multi-select field `field`; Undo ticks the options `old` again. */
  const clearOptions = (field: Field, old: readonly string[]) => {
    send(
      field,
      { value: null },
      () => saveValue(document.id, field, null),
      () => ({
        kind: 'undo',
        text: clearedNote(field),
        onUndo: () => {
          for (const optionId of old) tick(field, optionId, true);
        },
      }),
    );
  };

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => {
      setSaved(false);
    }, tickForMs);
    return () => {
      clearTimeout(timer);
    };
  }, [saved]);
  const closeNote = useCallback(() => {
    setNote(undefined);
  }, []);

  /** The document's values with the ones still being saved already applied. */
  const values = pending.reduce(applied, document.values);

  return { values, change, changeUsers, tick, clearOptions, saved, note, closeNote };
}

/** `values` with `change` applied: a whole value replaced or cleared, or one option ticked or not. */
function applied(values: Document['values'], change: PendingValue): Document['values'] {
  const rest = values.filter((each) => each.fieldId !== change.fieldId);
  if ('value' in change) {
    return change.value === null ? rest : [...rest, shownValue(change.fieldId, change.value)];
  }
  const old = values.find((each) => each.fieldId === change.fieldId)?.value;
  const ids = (Array.isArray(old) ? old : []).filter(
    (id): id is string => typeof id === 'string' && id !== change.optionId,
  );
  const value = change.chosen ? [...ids, change.optionId] : ids;
  return value.length === 0 ? rest : [...rest, { fieldId: change.fieldId, value }];
}

/** A value being saved as the document's values hold it. */
const shownValue = (
  fieldId: string,
  value: string | boolean | readonly ValueUser[],
): Document['values'][number] =>
  typeof value === 'object' ? { fieldId, value: [...value] } : { fieldId, value };

/** The box or menu open on one line: only one line is edited at a time. */
type Open = (OpenBox & { fieldId: string }) | { fieldId: string; menu: true };

/**
 * A document's Fields: a solid card under Tags listing the organization's fields in its
 * order, name left and value right, like the facts card. Someone who may edit (`canEdit`,
 * `documents.edit`) sees every field, empty ones as a faint "+ Add", and edits a value in place:
 * Enter or clicking away saves it at once (emptying the box clears it, with Undo), Esc cancels, and
 * a bad value keeps the box open with the reason (a link's shows while typing). A select field's option is chosen from a menu
 * instead, saved at once on one click ("None" clears it, with Undo), and a multi-select field's
 * options are ticked in a menu that stays open, each tick saved at once with its own call ("Clear
 * all" clears them, with Undo). A user field shows its users
 * as chips, picked and removed in place by an editor (`me` is the signed-in user, for "Me"); each
 * change saves at once with Undo. A yes/no field always shows its Not set / Yes / No switch to an
 * editor, saved on one tap. Anyone else sees only the filled fields, read-only. With `filledOnly`
 * (the details panel's quick look) an editor too sees only the filled fields, still changing them
 * in place. The card is hidden when there is no line to show, and from anyone but an editor when
 * the field list fails.
 */
export function DocumentFieldsSection({
  document,
  canEdit,
  me,
  onSaved,
  filledOnly = false,
}: {
  document: Document;
  canEdit: boolean;
  me?: ListedUser | undefined;
  onSaved: (document: Document) => void;
  filledOnly?: boolean;
}) {
  const fieldList = useFieldList(document.id);
  const { fields } = fieldList;
  const { values, change, changeUsers, tick, clearOptions, saved, note, closeNote } =
    useValueChanges(document, onSaved, fieldList);
  const phone = usePhone();
  const [open, setOpen] = useState<Open | undefined>();
  // The open box as last set, read by the blur that follows Enter or Esc before a re-render.
  const openNow = useRef(open);
  const reopen = (next: Open | undefined) => {
    openNow.current = next;
    setOpen(next);
  };

  if (fields === 'loading') return null;
  // Only an editor is told the list failed; anyone else just sees no card.
  const failed = Array.isArray(fields) ? undefined : fields.failed;
  if (failed !== undefined && !canEdit) return null;
  const lines = Array.isArray(fields) ? fieldLines(fields, values, canEdit && !filledOnly) : [];
  if (failed === undefined && lines.length === 0) return null;

  const commit = (field: BoxField, value: string | undefined) => {
    const box = openNow.current;
    if (box?.fieldId !== field.id || 'menu' in box) return;
    const read = readValue(field, box.draft);
    if ('problem' in read) {
      reopen({ ...box, problem: read.problem });
      return;
    }
    reopen(undefined);
    if (read.value !== (value ?? null)) change(field, read.value, value);
  };

  return (
    <section aria-label="Fields" className="mt-4">
      <div className="flex h-7 items-center gap-2">
        <h3 className="text-xs font-medium tracking-wide text-ink-3 uppercase">Fields</h3>
        {saved && (
          <span role="status" className="flex items-center gap-1 text-xs text-success">
            <Check aria-hidden className="size-3" /> Saved
          </span>
        )}
      </div>
      {failed !== undefined ? (
        <p className="mt-1 rounded-panel border border-line bg-surface px-3 py-1.5 text-sm text-ink-3">
          {failed}
        </p>
      ) : (
        <dl className="mt-1 divide-y divide-line rounded-panel border border-line bg-surface px-3 py-0.5 text-sm">
          {lines.map((line) => {
            if (line.kind === 'multiSelect') {
              const { field, value = [] } = line;
              return (
                <MultiSelectValueLine
                  key={field.id}
                  line={line}
                  canEdit={canEdit}
                  open={open?.fieldId === field.id}
                  phone={phone}
                  onOpen={() => {
                    reopen({ fieldId: field.id, menu: true });
                  }}
                  onTick={(optionId, chosen) => {
                    tick(field, optionId, chosen);
                  }}
                  onClearAll={() => {
                    clearOptions(field, value);
                  }}
                  onClose={() => {
                    reopen(undefined);
                  }}
                />
              );
            }
            if (line.kind === 'user') {
              const before = line.value ?? [];
              return (
                <UserValueLine
                  key={line.field.id}
                  line={line}
                  picking={
                    canEdit
                      ? {
                          me,
                          onChange: (after) => {
                            changeUsers(line.field, before, after);
                          },
                        }
                      : undefined
                  }
                />
              );
            }
            if (line.kind === 'yesNo') {
              const { field, value } = line;
              return (
                <YesNoValueLine
                  key={field.id}
                  line={line}
                  canEdit={canEdit}
                  onChange={(answer) => {
                    reopen(undefined);
                    if (answer !== (value ?? null)) change(field, answer, value);
                  }}
                />
              );
            }
            if (line.kind === 'select') {
              const { field, value } = line;
              return (
                <SelectValueLine
                  key={field.id}
                  line={line}
                  canEdit={canEdit}
                  open={open?.fieldId === field.id}
                  phone={phone}
                  onOpen={() => {
                    reopen({ fieldId: field.id, menu: true });
                  }}
                  onChoose={(optionId) => {
                    reopen(undefined);
                    if (optionId !== (value ?? null)) change(field, optionId, value);
                  }}
                  onClose={() => {
                    reopen(undefined);
                  }}
                />
              );
            }
            const { field, value } = line;
            if (field.type === 'date' || field.type === 'date_time') {
              return (
                <DateValueLine
                  key={field.id}
                  line={line}
                  canEdit={canEdit}
                  onChange={(next) => {
                    reopen(undefined);
                    change(field, next, value, next === null ? undefined : pickedNote(field, next));
                  }}
                />
              );
            }
            const box = open?.fieldId === field.id && !('menu' in open) ? open : undefined;
            return (
              <FieldValueLine
                key={field.id}
                field={field}
                value={value}
                canEdit={canEdit}
                box={box}
                onOpen={() => {
                  reopen({
                    fieldId: field.id,
                    draft: value === undefined ? '' : showValue(field, value),
                  });
                }}
                onType={(draft) => {
                  const problem = typingProblem(field, draft, box?.problem !== undefined);
                  reopen({ fieldId: field.id, draft, ...(problem !== undefined && { problem }) });
                }}
                onCommit={() => {
                  commit(field, value);
                }}
                onCancel={() => {
                  reopen(undefined);
                }}
              />
            );
          })}
        </dl>
      )}
      <PanelNoticeToast
        noteKey={note?.key === undefined ? undefined : String(note.key)}
        onClose={closeNote}
        note={note}
      />
    </section>
  );
}
