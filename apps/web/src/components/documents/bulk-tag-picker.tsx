'use client';

import { buttonVariants } from '@paperstack/ui/components/button';
import type { MenuAnchor } from '@paperstack/ui/components/anchored-menu';
import { PopoverSheet } from '@paperstack/ui/components/popover-sheet';
import { cn } from '@paperstack/ui/lib/cn';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TagDot } from '@/components/tags/tag-chip';
import {
  type BulkChip,
  bulkChips,
  bulkHint,
  changeFor,
  loadPickerTags,
  pickerChoices,
  type PickerTags,
} from '@/bulk-tags';
import type { Document } from '@/document-list';
import type { TagChange } from '@/document-tags';
import { tagChipClasses } from '@/tag-colors';
import { tagNameMaxLength } from '@/tag-limits';

/** What every chip button of the grid shares: its pill shape, focus ring and waiting look. */
const chipButton =
  'inline-flex h-7 max-w-full min-w-0 items-center rounded-full px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-wait disabled:opacity-60';

/** How each state of a chip looks: solid with a tick on all, dashed on some, plain on none. */
function chipClasses({ tag, on }: BulkChip): string {
  if (on === 'all') return tagChipClasses[tag.color];
  if (on === 'some') return cn(tagChipClasses[tag.color], 'border border-dashed border-current');
  return 'border border-line bg-surface text-ink';
}

/** One chip of the grid, which adds or removes its tag on every selected document when clicked. */
function BulkChipButton({
  chip,
  disabled,
  onClick,
}: {
  chip: BulkChip;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={chip.on === 'all' ? true : chip.on === 'some' ? 'mixed' : false}
      title={chip.tag.name}
      disabled={disabled}
      onClick={onClick}
      className={cn(chipButton, 'gap-1.5 hover:opacity-85', chipClasses(chip))}
    >
      {chip.on === 'all' && <Check aria-hidden className="size-3.5 shrink-0" />}
      {chip.on === 'none' && <TagDot color={chip.tag.color} className="size-2" />}
      <span className="truncate">{chip.tag.name}</span>
      {chip.on === 'some' && <span className="tabular-nums opacity-75">{chip.count}</span>}
    </button>
  );
}

/** "Create "X" and add", at the end of the chips. */
function CreateChip({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        chipButton,
        'gap-1 border border-dashed border-line text-accent hover:bg-hover',
      )}
    >
      <Plus aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

/**
 * **Tags ▾** in the selection bar: a pop-over grid of the organization's tag chips (a bottom
 * sheet on phones), each showing whether its tag is on all the `selected` documents (solid with a
 * tick), on some ("4/6", dashed) or on none (plain). A click hands the change to `onChange`: a
 * ticked tag comes off all of them, any other goes on all of them. Typing above the chips narrows
 * them; someone who may make tags (`canCreate`) is offered "Create "X" and add" for a name no tag
 * has, which hands the name to `onCreate`. While a change is saved (`busy`) the chips wait; after
 * it they load again, so a new tag (or a colleague's) shows. With `opened` (a row menu's Tags…, for
 * its one document) there is no button: it is open beside `opened.anchor` until it closes.
 */
export function BulkTagPicker({
  selected,
  busy,
  canCreate,
  onChange,
  onCreate,
  opened,
}: {
  selected: readonly Document[];
  busy: boolean;
  canCreate: boolean;
  onChange: (change: TagChange) => void;
  onCreate: (name: string) => void;
  opened?: { anchor: MenuAnchor; onClose: () => void } | undefined;
}) {
  const [shown, setShown] = useState(false);
  const open = opened !== undefined || shown;
  const setOpen = (next: boolean) => {
    if (opened && !next) opened.onClose();
    setShown(next);
  };
  const [typed, setTyped] = useState('');
  const [tags, setTags] = useState<PickerTags>();
  useEffect(() => {
    if (!open || busy) return;
    let current = true;
    void loadPickerTags().then((loaded) => {
      if (current) setTags(loaded);
    });
    return () => {
      current = false;
    };
  }, [open, busy]);
  const choices =
    tags?.kind === 'loaded' ? pickerChoices(tags.tags, typed, { canCreate }) : undefined;
  const create = (name: string) => {
    setTyped('');
    onCreate(name);
  };

  return (
    <PopoverSheet
      title="Tags"
      open={open}
      onOpenChange={setOpen}
      triggerClassName={buttonVariants({ size: 'sm' })}
      anchor={opened?.anchor}
      trigger={
        opened ? undefined : (
          <>
            Tags <ChevronDown aria-hidden />
          </>
        )
      }
    >
      <p className="px-4 pt-2 text-xs text-ink-2 md:pt-3">{bulkHint(selected.length)}</p>
      <div className="px-4 pt-3">
        <input
          type="search"
          aria-label={canCreate ? 'Find or create a tag' : 'Find a tag'}
          placeholder={canCreate ? 'Find or create a tag…' : 'Find a tag…'}
          value={typed}
          maxLength={tagNameMaxLength}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !choices?.create || busy) return;
            event.preventDefault();
            create(choices.create.name);
          }}
          className="h-8 w-full rounded-ctl border border-line bg-surface px-2.5 text-sm outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-accent/50"
        />
      </div>
      <div className="min-h-0 overflow-y-auto px-4 pt-3 pb-4">
        {tags === undefined ? (
          <p className="text-sm text-ink-3">Loading tags…</p>
        ) : tags.kind === 'failed' ? (
          <p role="alert" className="text-sm text-danger">
            {tags.message}
          </p>
        ) : !choices ? null : choices.tags.length === 0 && !choices.create ? (
          <p className="text-sm text-ink-3">{typed.trim() ? 'No tags match.' : 'No tags yet.'}</p>
        ) : (
          <div role="group" aria-label="Tags" className="flex flex-wrap gap-2">
            {bulkChips(choices.tags, selected).map((chip) => (
              <BulkChipButton
                key={chip.tag.id}
                chip={chip}
                disabled={busy}
                onClick={() => {
                  onChange(changeFor(chip));
                }}
              />
            ))}
            {choices.create && (
              <CreateChip
                label={choices.create.label}
                disabled={busy}
                onClick={() => {
                  if (choices.create) create(choices.create.name);
                }}
              />
            )}
          </div>
        )}
      </div>
    </PopoverSheet>
  );
}
