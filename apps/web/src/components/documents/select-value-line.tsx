'use client';

import { Check, ChevronLeft, Plus, Search } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import type { OptionField } from '@/field-list';
import { EditButton } from '@/components/documents/edit-in-place';
import { TagChip } from '@/components/tags/tag-chip';
import {
  chosenOption,
  optionsFound,
  optionsSearched,
  type SelectField,
  type SelectLine,
} from '@/field-values';

/** One choice of the menu: its label and whether it is the one chosen now. */
function Choice({
  checked,
  focused,
  onChoose,
  children,
}: {
  checked: boolean;
  /** Takes the focus as the menu opens, so Esc and Tab start from it. */
  focused: boolean;
  onChoose: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      // The menu opens on the user's own click, so taking the focus is expected.
      autoFocus={focused}
      onClick={onChoose}
      className="flex h-9 w-full shrink-0 items-center gap-2 rounded-ctl px-2 text-left text-sm outline-none hover:bg-hover focus-visible:bg-hover"
    >
      <span className="flex min-w-0 flex-1 items-center">{children}</span>
      {checked && <Check aria-hidden className="size-4 shrink-0 text-accent" />}
    </button>
  );
}

/**
 * The glass frame of an option field's menu, holding `children`: Esc closes it (and not the panel).
 * On phones it fills the panel as a page of its own, with "‹ Details" to go back.
 */
export function OptionMenuFrame({
  field,
  phone,
  onClose,
  children,
}: {
  field: OptionField;
  phone: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation(); // The panel hears Esc on the document.
    onClose();
  };
  return (
    <div
      onKeyDown={onKeyDown}
      {...(phone && { 'data-phone-page': true })}
      className={
        phone
          ? 'absolute inset-0 z-10 flex flex-col gap-2 rounded-panel glass-strong p-3'
          : 'mt-1.5 flex max-h-80 flex-col gap-1.5 rounded-pop glass-strong p-1.5 shadow-xl'
      }
    >
      {phone && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center gap-0.5 rounded-ctl pr-2 text-sm font-medium text-accent hover:bg-hover"
          >
            <ChevronLeft aria-hidden className="size-4" />
            Details
          </button>
          <span className="ml-auto truncate text-sm font-semibold">{field.name}</span>
        </div>
      )}
      {children}
    </div>
  );
}

/** The search box of an option field's menu; it takes the focus as the menu opens. */
export function OptionSearch({
  query,
  onSearch,
}: {
  query: string;
  onSearch: (query: string) => void;
}) {
  return (
    <label className="flex h-9 shrink-0 items-center gap-2 rounded-ctl border border-line bg-surface px-2.5 text-sm focus-within:ring-2 focus-within:ring-accent/50">
      <Search aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
      <input
        type="search"
        aria-label="Find an option"
        placeholder="Find an option"
        autoComplete="off"
        // The menu opens on the user's own click, so taking the focus is expected.
        autoFocus
        value={query}
        onChange={(event) => {
          onSearch(event.target.value);
        }}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"
      />
    </label>
  );
}

/** Why an option field's menu lists no option: the field has none, or none matches `query`. */
export function noOptionsText(field: OptionField, found: readonly unknown[], query: string) {
  if (field.options.length === 0) return 'This field has no options yet.';
  if (found.length === 0) return `No option called “${query.trim()}”`;
  return undefined;
}

/** The faint "+ Add" an editor sees on an empty field. */
export const addHint = (
  <span className="inline-flex items-center gap-1 text-ink-3">
    <Plus aria-hidden className="size-3.5" />
    Add
  </span>
);

/**
 * One option field's line of the Fields card: the name on the left and `shown` (its value) on the
 * right, as it stays while the field's menu (`menu`) is open under it, across the line's width.
 */
export function OptionLineFrame({
  name,
  shown,
  menu,
}: {
  name: string;
  shown: ReactNode;
  menu?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 py-1.5">
      <dt className="shrink-0 text-ink-3">{name}</dt>
      <dd className="min-w-0 flex-1 text-right">{shown}</dd>
      {menu !== undefined && <dd className="basis-full">{menu}</dd>}
    </div>
  );
}

/**
 * The glass menu of a select field: "None" first, then the options in the field's option order,
 * with a search box at the top once there are more than 10. One click chooses (`onChoose`, `null`
 * for None).
 */
function SelectMenu({
  field,
  value,
  phone,
  onChoose,
  onClose,
}: {
  field: SelectField;
  value: string | undefined;
  phone: boolean;
  onChoose: (optionId: string | null) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const found = optionsFound(field, query);
  const searched = optionsSearched(field);
  const empty = noOptionsText(field, found, query);

  return (
    <OptionMenuFrame field={field} phone={phone} onClose={onClose}>
      {searched && <OptionSearch query={query} onSearch={setQuery} />}
      <div
        role="menu"
        aria-label={field.name}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        <Choice
          checked={value === undefined}
          focused={!searched && value === undefined}
          onChoose={() => {
            onChoose(null);
          }}
        >
          <span className="text-ink-2">None</span>
        </Choice>
        {found.map((option) => (
          <Choice
            key={option.id}
            checked={option.id === value}
            focused={!searched && option.id === value}
            onChoose={() => {
              onChoose(option.id);
            }}
          >
            <TagChip name={option.name} color={option.color} />
          </Choice>
        ))}
      </div>
      {empty !== undefined && <p className="px-2 pb-1 text-sm text-ink-3">{empty}</p>}
    </OptionMenuFrame>
  );
}

/**
 * One select field's line of the Fields card: the name on the left, the chosen option as a small
 * chip in its color on the right. For someone who may edit (`canEdit`) the value, or a faint
 * "+ Add" when empty, opens the field's menu under the line (`open`); anyone else sees the chip
 * only.
 */
export function SelectValueLine({
  line: { field, value },
  canEdit,
  open,
  phone,
  onOpen,
  onChoose,
  onClose,
}: {
  line: SelectLine;
  canEdit: boolean;
  open: boolean;
  /** Whether the screen is phone width, where the menu fills the panel. */
  phone: boolean;
  onOpen: () => void;
  onChoose: (optionId: string | null) => void;
  onClose: () => void;
}) {
  const option = chosenOption(field, value);
  const chip = option && <TagChip name={option.name} color={option.color} />;
  if (!canEdit) return <OptionLineFrame name={field.name} shown={chip} />;
  return (
    <OptionLineFrame
      name={field.name}
      shown={
        <EditButton label={field.name} alignEnd onOpen={open ? onClose : onOpen}>
          {chip ?? addHint}
        </EditButton>
      }
      menu={
        open ? (
          <SelectMenu
            field={field}
            value={option?.id}
            phone={phone}
            onChoose={onChoose}
            onClose={onClose}
          />
        ) : undefined
      }
    />
  );
}
