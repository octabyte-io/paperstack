'use client';

import { Check, Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PanelNoticeToast } from '@/components/documents/panel-notice';
import { TagDot } from '@/components/tags/tag-chip';
import { TagPicker } from '@/components/tags/tag-picker';
import type { Document } from '@/document-list';
import {
  arrivedTags,
  documentFullText,
  nextTagEdits,
  noTagEdits,
  removedNote,
  saveTagChange,
  shownTags,
  type TagChange,
  type TagEdits,
  tagsSection,
} from '@/document-tags';

/** How long the "Saved" tick shows after a tag change is saved. */
const tickForMs = 1500;

/**
 * The tag changes made on `document`: each shows at once and is saved with one call; the saved
 * document goes to `onSaved`, so the panel shows it as the api answered (with colleagues' tags),
 * and the page is refreshed from the server, so the sidebar's tag counts follow.
 */
function useTagEdits(document: Document, onSaved: (document: Document) => void) {
  const edits = useRef(noTagEdits);
  const [state, setState] = useState<TagEdits>(noTagEdits);
  const apply = useCallback((event: Parameters<typeof nextTagEdits>[1]) => {
    const step = nextTagEdits(edits.current, event);
    edits.current = step.state;
    setState(step.state);
    return step.send;
  }, []);

  const router = useRouter();
  const change = (tagChange: TagChange) => {
    const send = apply({ type: 'start', change: tagChange });
    if (!send) return;
    void saveTagChange(document.id, tagChange).then((outcome) => {
      if (outcome.kind === 'saved') {
        onSaved(outcome.document);
        router.refresh(); // The sidebar's most-used tags count this document now (or no more).
      }
      apply({ type: 'answered', key: send.key, outcome });
    });
  };

  useEffect(() => {
    if (!state.saved) return;
    const timer = setTimeout(() => {
      apply({ type: 'tickShown' });
    }, tickForMs);
    return () => {
      clearTimeout(timer);
    };
  }, [state.saved, apply]);
  const closeNote = useCallback(() => {
    apply({ type: 'noteClosed' });
  }, [apply]);

  return { state, change, closeNote };
}

/**
 * The ids of the tags of `shown` that arrived on document `documentId` from elsewhere since it
 * opened (a plugin section's Accept, say), so each glows for a moment as it appears.
 */
function useArrivedTags(
  documentId: string,
  shown: readonly Document['tags'][number][],
  pending: readonly TagChange[],
) {
  const before = useRef<{ documentId: string; ids: readonly string[] }>(undefined);
  const [arrived, setArrived] = useState<{ documentId: string; ids: ReadonlySet<string> }>();
  // Runs after each draw; only tags new since the last one count.
  useEffect(() => {
    const seen = before.current?.documentId === documentId ? before.current.ids : undefined;
    const fresh = arrivedTags(seen, shown, pending);
    before.current = { documentId, ids: shown.map(({ id }) => id) };
    if (fresh.length === 0) return;
    setArrived((now) => ({
      documentId,
      ids: new Set([...(now?.documentId === documentId ? now.ids : []), ...fresh]),
    }));
  }, [documentId, shown, pending]);
  return arrived?.documentId === documentId ? arrived.ids : new Set<string>();
}

/**
 * The details panel's Tags: "Tags · n" with "+ Add", then a solid card with the document's tags
 * one per line (color dot, full name, × to remove) and the "Add a tag…" box as the last line. Each
 * change saves at once with a small "Saved" tick; a removal shows "Removed 'X'" with Undo, and a
 * failed change goes back and shows why. A tag put on the document from elsewhere (a plugin
 * section's Accept) glows for a moment as it appears. With `canCreate` a new tag can be made from
 * the box. Without `canEdit` the tags only show, or "No tags".
 */
export function DocumentTagsSection({
  document,
  canEdit,
  canCreate,
  onSaved,
}: {
  document: Document;
  /** Whether the signed-in person may change the document's tags (`documents.edit`). */
  canEdit: boolean;
  /** Whether the signed-in person may make new tags (`tags.create`). */
  canCreate: boolean;
  onSaved: (document: Document) => void;
}) {
  const { state, change, closeNote } = useTagEdits(document, onSaved);
  const box = useRef<HTMLInputElement>(null);
  const shown = shownTags(
    document.tags,
    state.pending.map((edit) => edit.change),
  );
  const arrived = useArrivedTags(
    document.id,
    shown,
    state.pending.map((edit) => edit.change),
  );
  const section = tagsSection(canEdit, shown.length);
  const remove = (tag: Document['tags'][number]) => {
    change({ kind: 'remove', tag });
  };
  const { note } = state;

  return (
    <section aria-label="Tags" className="mt-4">
      <div className="flex h-7 items-center gap-2">
        <h3 className="text-xs font-medium tracking-wide text-ink-3 uppercase">
          {section.heading}
        </h3>
        {state.saved && (
          <span role="status" className="flex items-center gap-1 text-xs text-success">
            <Check aria-hidden className="size-3" /> Saved
          </span>
        )}
        {section.box === 'open' && (
          <button
            type="button"
            onClick={() => box.current?.focus()}
            className="ml-auto inline-flex items-center gap-1 rounded-ctl px-1.5 py-0.5 text-xs font-medium text-accent hover:bg-hover"
          >
            <Plus aria-hidden className="size-3.5" />
            Add
          </button>
        )}
      </div>
      <ul className="mt-1 rounded-panel border border-line bg-surface py-1 text-sm">
        {shown.map((tag) => (
          <li
            key={tag.id}
            className={`flex min-h-8 items-center gap-2.5 px-3 ${arrived.has(tag.id) ? 'motion-safe:animate-fresh' : ''}`}
          >
            <TagDot color={tag.color} />
            <span className="min-w-0 flex-1 break-words">{tag.name}</span>
            {section.removable && (
              <button
                type="button"
                aria-label={`Remove ${tag.name}`}
                title={`Remove ${tag.name}`}
                onClick={() => {
                  remove(tag);
                }}
                className="grid size-6 shrink-0 place-items-center rounded-ctl text-ink-3 hover:bg-hover hover:text-ink"
              >
                <X aria-hidden className="size-3.5" />
              </button>
            )}
          </li>
        ))}
        {section.empty && <li className="px-3 py-1.5 text-ink-3">No tags</li>}
        {section.box === 'full' && <li className="px-3 py-1.5 text-ink-3">{documentFullText}</li>}
        {section.box === 'open' && (
          <li>
            <TagPicker
              inputRef={box}
              onDocument={shown}
              canCreate={canCreate}
              onAdd={(tag) => {
                change({ kind: 'add', tag });
              }}
              onRemoveLast={remove}
            />
          </li>
        )}
      </ul>
      <PanelNoticeToast
        noteKey={note?.kind === 'removed' ? note.tag.id : undefined}
        onClose={closeNote}
        note={
          note?.kind === 'removed'
            ? {
                kind: 'undo',
                text: removedNote(note.tag),
                onUndo: () => {
                  change({ kind: 'add', tag: note.tag });
                },
              }
            : note
        }
      />
    </section>
  );
}
