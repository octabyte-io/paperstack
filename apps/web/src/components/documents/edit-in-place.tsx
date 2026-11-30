'use client';

import { LoaderCircle, Pencil } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react';
import {
  type EditableField,
  type InPlace,
  type InPlaceEvent,
  keyAction,
  lockedTail,
  nextInPlace,
  saveEdit,
} from '@/document-edit';
import type { Document } from '@/document-list';

/**
 * The state of one in-place field of `document`, and `dispatch` to move it on: a commit that
 * changes something sends only that change, and the saved document goes to `onSaved`.
 */
export function useInPlace(
  document: Document,
  field: EditableField,
  onSaved: (document: Document) => void,
) {
  const [state, setState] = useState<InPlace>({ kind: 'showing' });
  // The latest state, read by events that arrive before a re-render (the box's blur as it closes).
  const current = useRef(state);

  const dispatch = (event: InPlaceEvent) => {
    const step = nextInPlace(current.current, event, document, field);
    current.current = step.state;
    setState(step.state);
    if (!step.send) return;
    void saveEdit(document.id, step.send).then((outcome) => {
      dispatch(
        outcome.kind === 'saved' ? { type: 'saved' } : { type: 'failed', message: outcome.message },
      );
      if (outcome.kind === 'saved') onSaved(outcome.document);
    });
  };

  /** Hands a key pressed in the box to the field: Esc closes only the box, not the whole panel. */
  const onKeyDown = (event: KeyboardEvent) => {
    const action = keyAction(event, field);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
    dispatch({ type: action });
  };

  return { state, dispatch, onKeyDown };
}

/** The button showing an editable value: clicking it opens the box; a faint pencil hints at it. */
export function EditButton({
  label,
  onOpen,
  alignEnd = false,
  children,
}: {
  label: string;
  onOpen: () => void;
  alignEnd?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={`Edit ${label.toLowerCase()}`}
      onClick={onOpen}
      className="group -mx-1 flex w-[calc(100%+0.5rem)] min-w-0 cursor-text items-start gap-1.5 rounded-ctl px-1 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      <span className={`min-w-0 flex-1 break-words ${alignEnd ? 'text-right' : ''}`}>
        {children}
      </span>
      <Pencil
        aria-hidden
        className="mt-[0.2em] size-3.5 shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100"
        strokeWidth={1.75}
      />
    </button>
  );
}

/**
 * The frame of an open in-place box: the accent ring (red with a problem), a spinner while saving,
 * and the problem under it. `box` renders the input given its accessibility props.
 */
export function InPlaceFrame({
  state,
  box,
  footer,
}: {
  state: Exclude<InPlace, { kind: 'showing' }>;
  box: (props: { 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
  /** Shown under the box, beside any problem (such as a character counter). */
  footer?: ReactNode;
}) {
  const problemId = useId();
  const problem = state.kind === 'editing' ? state.problem : undefined;
  return (
    <div>
      <div className="flex items-center gap-1 rounded-ctl border border-accent bg-surface px-2 ring-2 ring-accent/20 has-aria-invalid:border-danger has-aria-invalid:ring-danger/20">
        {box({
          'aria-invalid': problem !== undefined,
          'aria-describedby': problem ? problemId : undefined,
        })}
        {state.kind === 'saving' && (
          <LoaderCircle
            aria-label="Saving"
            className="mt-2.5 size-4 shrink-0 animate-spin self-start text-ink-3"
          />
        )}
      </div>
      {(problem ?? footer) && (
        <div className="mt-1 flex items-start gap-2 text-xs">
          <p id={problemId} role="alert" className="flex-1 text-danger">
            {problem}
          </p>
          {footer}
        </div>
      )}
    </div>
  );
}

/**
 * One document detail edited in place (the title, or the file name with its extension as a locked
 * tail). Clicking the text turns it into a text box right there: Enter or clicking away saves, Esc
 * cancels. Only a changed value is sent; the saved document goes to `onSaved`. A faint pencil
 * shows on hover, and always on touch screens. Without `canEdit` it is plain text.
 */
export function EditInPlace({
  document,
  field,
  label,
  canEdit,
  onSaved,
  alignEnd = false,
  children,
}: {
  document: Document;
  field: Exclude<EditableField, 'description'>;
  /** What is edited, for the box and button's accessible names ("Title"). */
  label: string;
  canEdit: boolean;
  onSaved: (document: Document) => void;
  /** Lines the shown value up on the right, as in a facts card. */
  alignEnd?: boolean;
  /** The value as shown when not editing. */
  children: ReactNode;
}) {
  const { state, dispatch, onKeyDown } = useInPlace(document, field, onSaved);

  if (!canEdit) return children;

  if (state.kind === 'showing') {
    return (
      <EditButton
        label={label}
        alignEnd={alignEnd}
        onOpen={() => {
          dispatch({ type: 'open' });
        }}
      >
        {children}
      </EditButton>
    );
  }

  const tail = field === 'fileName' ? lockedTail(document) : '';
  return (
    <InPlaceFrame
      state={state}
      box={(invalid) => (
        <>
          <input
            // The box opens on the person's own click, so taking the focus is expected.
            autoFocus
            aria-label={label}
            {...invalid}
            value={state.draft}
            readOnly={state.kind === 'saving'}
            onChange={(event) => {
              dispatch({ type: 'type', draft: event.target.value });
            }}
            onKeyDown={onKeyDown}
            onBlur={() => {
              dispatch({ type: 'commit' });
            }}
            className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
          {tail !== '' && (
            <span
              className="shrink-0 text-sm text-ink-3"
              title="The extension can't be changed here"
            >
              {tail}
            </span>
          )}
        </>
      )}
    />
  );
}
