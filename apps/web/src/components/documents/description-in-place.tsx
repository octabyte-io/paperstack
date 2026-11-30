'use client';

import { Plus } from 'lucide-react';
import { useState } from 'react';
import { EditButton, InPlaceFrame, useInPlace } from '@/components/documents/edit-in-place';
import { descriptionCounter, shownDescription } from '@/document-edit';
import type { Document } from '@/document-list';

/** The description as text: line breaks kept, cut to 4 lines while `clamped`. */
function DescriptionText({ text, clamped }: { text: string; clamped: boolean }) {
  return (
    <span className={`block whitespace-pre-wrap ${clamped ? 'line-clamp-4' : ''}`}>{text}</span>
  );
}

/**
 * The document's description in the details panel, written in place. Clicking it (or "+ Add a
 * description" when empty) turns it into a multi-line box right there: Enter adds a line,
 * Ctrl/⌘+Enter or clicking away saves, Esc cancels. A counter shows near the 2,000-character
 * limit. A long description shows 4 lines and "Show more". Without `canEdit` it is plain text, and
 * nothing at all when empty.
 */
export function DescriptionInPlace({
  document,
  canEdit,
  onSaved,
}: {
  document: Document;
  canEdit: boolean;
  onSaved: (document: Document) => void;
}) {
  const { state, dispatch, onKeyDown } = useInPlace(document, 'description', onSaved);
  const [expanded, setExpanded] = useState(false);
  const open = () => {
    dispatch({ type: 'open' });
  };

  if (state.kind !== 'showing') {
    const counter = descriptionCounter(state.draft);
    return (
      <div className="mt-2">
        <InPlaceFrame
          state={state}
          footer={
            counter && (
              <span
                aria-live="polite"
                className={`shrink-0 tabular-nums ${counter.over ? 'text-danger' : 'text-ink-3'}`}
              >
                {counter.text}
              </span>
            )
          }
          box={(invalid) => (
            <textarea
              // The box opens on the person's own click, so taking the focus is expected.
              autoFocus
              aria-label="Description"
              {...invalid}
              value={state.draft}
              readOnly={state.kind === 'saving'}
              placeholder="What is this document about?"
              onFocus={(event) => {
                const end = event.currentTarget.value.length;
                event.currentTarget.setSelectionRange(end, end);
              }}
              onChange={(event) => {
                dispatch({ type: 'type', draft: event.target.value });
              }}
              onKeyDown={onKeyDown}
              onBlur={() => {
                dispatch({ type: 'commit' });
              }}
              className="field-sizing-content max-h-64 min-h-20 min-w-0 flex-1 resize-none bg-transparent py-2 text-sm outline-none placeholder:text-ink-3"
            />
          )}
        />
      </div>
    );
  }

  const shown = shownDescription(document.description, canEdit);
  if (shown.kind === 'none') return null;
  if (shown.kind === 'add') {
    return (
      <button
        type="button"
        onClick={open}
        className="-mx-1 mt-2 flex items-center gap-1.5 rounded-ctl px-1 text-sm text-ink-3 outline-none hover:bg-hover hover:text-ink-2 focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        <Plus aria-hidden className="size-3.5" strokeWidth={1.75} />
        Add a description
      </button>
    );
  }

  const text = <DescriptionText text={document.description} clamped={shown.long && !expanded} />;
  return (
    <div className="mt-2 text-sm text-ink-2">
      {shown.editable ? (
        <EditButton label="Description" onOpen={open}>
          {text}
        </EditButton>
      ) : (
        text
      )}
      {shown.long && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded);
          }}
          className="mt-0.5 rounded-ctl text-xs font-medium text-accent outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}
