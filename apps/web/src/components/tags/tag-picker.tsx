'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { Lock, Plus } from 'lucide-react';
import { type RefObject, useEffect, useId, useRef, useState } from 'react';
import { CreateTagStep } from '@/components/tags/create-tag-step';
import { TagOptions } from '@/components/tags/tag-option';
import { findTags, matchesEnd, tagBoxKey } from '@/document-tags';
import type { DocumentTag } from '@/tag-line';
import { tagNameMaxLength } from '@/tag-limits';

/** How long typing rests before the tag list is asked, in milliseconds. */
const searchAfterMs = 150;

/**
 * The tags the tag list offers for `typed` while the box is `open`, whether a tag has exactly that
 * name, why none when asking failed, and whether the answer is for what is typed now.
 */
function useMatches(typed: string, open: boolean, onDocument: readonly DocumentTag[]) {
  const [found, setFound] = useState<{
    typed: string;
    tags: DocumentTag[];
    exact?: boolean;
    problem?: string;
  }>();
  const onDocumentNow = useRef(onDocument);
  useEffect(() => {
    onDocumentNow.current = onDocument;
  }, [onDocument]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    const timer = setTimeout(() => {
      void findTags(typed, onDocumentNow.current).then((answer) => {
        if (!current) return;
        setFound(
          answer.kind === 'found'
            ? { typed, tags: answer.tags, exact: answer.exact }
            : { typed, tags: [], problem: answer.message },
        );
      });
    }, searchAfterMs);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [typed, open]);
  // A tag added since the list answered leaves it at once.
  const tags = (found?.tags ?? []).filter((tag) => !onDocument.some((on) => on.id === tag.id));
  const answered = found?.typed === typed;
  // Until the list answers for what is typed now, it isn't known whether the name is new.
  const exact = !answered || found.problem !== undefined || (found.exact ?? false);
  return { tags, exact, problem: found?.problem, answered };
}

/**
 * The "Add a tag…" box: typing lists the matching tags from the organization's tag list under it;
 * ↑ and ↓ move, Enter or a click hands the tag to `onAdd`. When no tag has exactly the typed name,
 * "Create '…'" ends the matches and opens the create step, whose tag goes to `onAdd` too; without
 * `canCreate` (`tags.create`) a line with a lock says why not instead. One Backspace in the empty
 * box hands the document's last tag (of `onDocument`) to `onRemoveLast`. Esc closes the matches.
 */
export function TagPicker({
  onDocument,
  canCreate,
  onAdd,
  onRemoveLast,
  inputRef,
}: {
  /** The tags the document shows, which are not offered again. */
  onDocument: readonly DocumentTag[];
  /** Whether the signed-in person may make new tags (`tags.create`). */
  canCreate: boolean;
  onAdd: (tag: DocumentTag) => void;
  onRemoveLast: (tag: DocumentTag) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [making, setMaking] = useState<string>();
  const ownBox = useRef<HTMLInputElement>(null);
  const box = inputRef ?? ownBox;
  const { tags: matches, exact, problem, answered } = useMatches(typed, open, onDocument);
  const end = matchesEnd(typed, { exact, canCreate });
  const creates = end.kind === 'create';
  const listId = useId();
  const optionId = (index: number) => `${listId}-${String(index)}`;
  const choices = matches.length + (creates ? 1 : 0);

  const add = (tag: DocumentTag) => {
    onAdd(tag);
    setTyped('');
    setActive(0);
  };
  const startCreating = () => {
    if (end.kind !== 'create') return;
    setMaking(end.name);
    setOpen(false);
  };
  const stopCreating = () => {
    setMaking(undefined);
    box.current?.focus();
  };

  return (
    <div className="relative">
      <input
        ref={box}
        value={typed}
        maxLength={tagNameMaxLength}
        placeholder="Add a tag…"
        aria-label="Add a tag"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active < choices ? optionId(active) : undefined}
        onFocus={() => {
          setMaking(undefined);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
        }}
        onChange={(event) => {
          setTyped(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          const step = tagBoxKey(event.key, {
            typed,
            matches,
            creates,
            active,
            shown: onDocument,
          });
          if (step.kind === 'none') return;
          if (step.kind === 'close') {
            if (!open) return; // Esc on a closed box closes the panel, as anywhere else in it.
            event.stopPropagation();
            event.nativeEvent.stopImmediatePropagation(); // The panel hears Esc on the document.
          }
          event.preventDefault();
          if (step.kind === 'move') {
            setOpen(true);
            setActive(step.active);
          } else if (step.kind === 'add') add(step.tag);
          else if (step.kind === 'create') startCreating();
          else if (step.kind === 'remove') onRemoveLast(step.tag);
          else setOpen(false);
        }}
        className="h-8 w-full bg-transparent px-3 text-sm outline-none placeholder:text-ink-3"
      />
      {open && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-pop border border-line bg-surface p-1 text-sm shadow-xl">
          <ul id={listId} role="listbox" aria-label="Matching tags">
            <TagOptions
              tags={matches}
              active={active}
              optionId={optionId}
              onActive={setActive}
              onPick={add}
            />
            {end.kind === 'create' && (
              <li
                id={optionId(matches.length)}
                role="option"
                aria-selected={active === matches.length}
                onMouseDown={(event) => {
                  event.preventDefault(); // Keeps the box focused.
                }}
                onMouseEnter={() => {
                  setActive(matches.length);
                }}
                onClick={startCreating}
                className={cn(
                  'flex cursor-pointer items-center gap-2.5 rounded-ctl px-2.5 py-1.5',
                  matches.length > 0 && 'mt-1',
                  active === matches.length && 'bg-hover',
                )}
              >
                <Plus aria-hidden className="size-3.5 shrink-0 text-accent" />
                <span className="min-w-0 truncate" title={end.label}>
                  {end.label}
                </span>
              </li>
            )}
          </ul>
          {end.kind === 'locked' && (
            <p className="flex items-start gap-2 px-2.5 py-1.5 text-ink-3">
              <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              <span>{end.text}</span>
            </p>
          )}
          {choices === 0 && end.kind === 'none' && answered && (
            <p className={cn('px-2.5 py-1.5', problem ? 'text-danger' : 'text-ink-3')}>
              {problem ?? 'No matching tags'}
            </p>
          )}
        </div>
      )}
      {making !== undefined && (
        <div className="absolute inset-x-0 top-full z-10 mt-1 rounded-pop border border-line bg-surface p-1 text-sm shadow-xl">
          <CreateTagStep
            name={making}
            onMade={(tag) => {
              add(tag);
              stopCreating();
            }}
            onBack={stopCreating}
          />
        </div>
      )}
    </div>
  );
}
