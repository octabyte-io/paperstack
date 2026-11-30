'use client';

import { cn } from '@paperstack/ui/lib/cn';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { EditButton } from '@/components/documents/edit-in-place';
import {
  addHint,
  noOptionsText,
  OptionLineFrame,
  OptionMenuFrame,
  OptionSearch,
} from '@/components/documents/select-value-line';
import { TagChip } from '@/components/tags/tag-chip';
import {
  chosenOptions,
  type MultiSelectField,
  type MultiSelectLine,
  optionsFound,
} from '@/field-values';

/** How many chosen options a line shows before "+n". */
const chipsShownMax = 2;

type Option = MultiSelectField['options'][number];

/** Chosen options as chips in a row, the first `max` of them then "+n" for the rest. */
function Chips({ options, max = options.length }: { options: Option[]; max?: number }) {
  const more = options.length - max;
  return (
    <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1">
      {options.slice(0, max).map((option) => (
        <TagChip key={option.id} name={option.name} color={option.color} />
      ))}
      {more > 0 && <span className="text-xs font-medium text-ink-2">+{more}</span>}
    </span>
  );
}

/**
 * The glass menu of a multi-select field: every chosen option as a chip with ×, a search box, an
 * "n of m chosen · Clear all" line and a tick box per option in the field's option order. Each
 * tick, untick or × goes to `onTick` and the menu stays open; Clear all goes to `onClearAll`.
 */
function MultiSelectMenu({
  field,
  chosen,
  phone,
  onTick,
  onClearAll,
  onClose,
}: {
  field: MultiSelectField;
  chosen: Option[];
  phone: boolean;
  onTick: (optionId: string, chosen: boolean) => void;
  onClearAll: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const found = optionsFound(field, query);
  const empty = noOptionsText(field, found, query);
  const isChosen = (option: Option) => chosen.some((each) => each.id === option.id);

  return (
    <OptionMenuFrame field={field} phone={phone} onClose={onClose}>
      {chosen.length > 0 && (
        <ul aria-label={`Chosen ${field.name.toLowerCase()}`} className="flex flex-wrap gap-1 px-1">
          {chosen.map((option) => (
            <li key={option.id} className="max-w-full min-w-0">
              <TagChip name={option.name} color={option.color} className="pr-0.5">
                <button
                  type="button"
                  aria-label={`Remove ${option.name}`}
                  title={`Remove ${option.name}`}
                  onClick={() => {
                    onTick(option.id, false);
                  }}
                  className="ml-0.5 grid size-4 shrink-0 place-items-center rounded-full hover:bg-hover"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </TagChip>
            </li>
          ))}
        </ul>
      )}
      <OptionSearch query={query} onSearch={setQuery} />
      <p className="flex items-center gap-1 px-2 text-xs text-ink-3">
        {chosen.length} of {field.options.length} chosen ·
        <button
          type="button"
          disabled={chosen.length === 0}
          onClick={onClearAll}
          className="rounded-ctl px-1 font-medium text-accent hover:bg-hover disabled:text-ink-3 disabled:hover:bg-transparent"
        >
          Clear all
        </button>
      </p>
      <div
        role="menu"
        aria-label={field.name}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {found.map((option) => {
          const checked = isChosen(option);
          return (
            <button
              key={option.id}
              type="button"
              role="menuitemcheckbox"
              aria-checked={checked}
              onClick={() => {
                onTick(option.id, !checked);
              }}
              className="flex h-9 w-full shrink-0 items-center gap-2 rounded-ctl px-2 text-left text-sm outline-none hover:bg-hover focus-visible:bg-hover"
            >
              <span
                aria-hidden
                className={cn(
                  'grid size-4 shrink-0 place-items-center rounded-[4px] border',
                  checked ? 'border-primary bg-primary text-primary-ink' : 'border-line bg-surface',
                )}
              >
                {checked && <Check className="size-3" strokeWidth={3} />}
              </span>
              <TagChip name={option.name} color={option.color} />
            </button>
          );
        })}
      </div>
      {empty !== undefined && <p className="px-2 pb-1 text-sm text-ink-3">{empty}</p>}
    </OptionMenuFrame>
  );
}

/** A Viewer's line value: the chips, and when there are more than 2, a click shows them all. */
function ReadOnlyChips({ field, chosen }: { field: MultiSelectField; chosen: Option[] }) {
  const [expanded, setExpanded] = useState(false);
  if (expanded || chosen.length <= chipsShownMax) return <Chips options={chosen} />;
  return (
    <button
      type="button"
      aria-label={`Show every ${field.name.toLowerCase()}`}
      onClick={() => {
        setExpanded(true);
      }}
      className="-mx-1 rounded-ctl px-1 hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
    >
      <Chips options={chosen} max={chipsShownMax} />
    </button>
  );
}

/**
 * One multi-select field's line of the Fields card: the name on the left, the chosen options as
 * small chips in their colors and the field's option order on the right, at most 2 then "+n". For
 * someone who may edit (`canEdit`) the value, or a faint "+ Add" when empty, opens the field's menu
 * under the line (`open`); anyone else sees the chips only, and clicking "+n" shows them all.
 */
export function MultiSelectValueLine({
  line: { field, value },
  canEdit,
  open,
  phone,
  onOpen,
  onTick,
  onClearAll,
  onClose,
}: {
  line: MultiSelectLine;
  canEdit: boolean;
  open: boolean;
  /** Whether the screen is phone width, where the menu fills the panel. */
  phone: boolean;
  onOpen: () => void;
  onTick: (optionId: string, chosen: boolean) => void;
  onClearAll: () => void;
  onClose: () => void;
}) {
  const chosen = chosenOptions(field, value);
  if (!canEdit) {
    return (
      <OptionLineFrame name={field.name} shown={<ReadOnlyChips field={field} chosen={chosen} />} />
    );
  }
  return (
    <OptionLineFrame
      name={field.name}
      shown={
        <EditButton label={field.name} alignEnd onOpen={open ? onClose : onOpen}>
          {chosen.length === 0 ? addHint : <Chips options={chosen} max={chipsShownMax} />}
        </EditButton>
      }
      menu={
        open ? (
          <MultiSelectMenu
            field={field}
            chosen={chosen}
            phone={phone}
            onTick={onTick}
            onClearAll={onClearAll}
            onClose={onClose}
          />
        ) : undefined
      }
    />
  );
}
