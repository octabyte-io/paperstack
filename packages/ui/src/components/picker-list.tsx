'use client';

import { ChevronRight, type LucideIcon, Search } from 'lucide-react';
import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';

/** One row of a {@link PickerList}. */
export interface PickerListRow {
  /** Names the row among the others; unique in the list. */
  key: string;
  label: string;
  icon: LucideIcon;
  /** How far in it is drawn (0 for none). */
  depth: number;
  /** Whether it has rows under it to open; it then gets a chevron. */
  hasChildren?: boolean;
  /** Whether the rows under it show. */
  open?: boolean;
  /** Faded text after the label on the same line, such as where it sits ("Name — Clients › Acme"). */
  detail?: string | undefined;
  /** A small mark right after the label, such as an icon saying the folder is limited. */
  mark?: ReactNode;
  /** A short note in a pill at the row's end ("Current", or why it can't be picked). */
  note?: string | undefined;
  /** Drawn greyed: it can be looked at but not picked. */
  muted?: boolean;
  /** The name of a section starting at this row ("Recent"), drawn as a small heading above it. */
  heading?: string | undefined;
}

/** The id of the row `key` in the list `listId`, for `aria-activedescendant`. */
export const pickerRowId = (listId: string, key: string) => `${listId}-${key}`;

/**
 * A search box for a {@link PickerList}: focus stays in it while ↑↓ (handled by `onKeyDown`) move
 * through the list, which `activeId` names to screen readers.
 */
export function PickerSearch({
  value,
  onChange,
  onKeyDown,
  listId,
  activeId,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** The id of the list it searches. */
  listId: string;
  /** The id of the picked row, if any. */
  activeId?: string | undefined;
  placeholder: string;
}) {
  return (
    <label className="flex h-9 items-center gap-2 rounded-ctl border border-line bg-surface px-2.5 text-sm focus-within:ring-2 focus-within:ring-accent/50">
      <Search aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
      <input
        type="search"
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-label={placeholder}
        autoComplete="off"
        autoFocus
        value={value}
        placeholder={placeholder}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onKeyDown={onKeyDown}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"
      />
      <kbd
        aria-hidden
        className="hidden rounded border border-line px-1 text-[10px] text-ink-3 sm:inline"
      >
        ↑↓ ↵
      </kbd>
    </label>
  );
}

/**
 * A list of places to pick from, drawn as an indented tree on a solid surface (put it inside a
 * glass pop-up): each row has a chevron when it has rows under it, an icon, its label with optional
 * faded detail after it (cut short with "…"), an optional mark, and a note pill. A click picks a row (`onSelect`), a
 * double click takes it (`onActivate`), the chevron opens or closes it (`onToggle`). The picked row
 * is highlighted and kept in view. A row with a `heading` starts a section. `empty` shows when
 * there are no rows.
 */
export function PickerList({
  id,
  label,
  rows,
  selected,
  onSelect,
  onToggle,
  onActivate,
  empty,
}: {
  id: string;
  /** What the list holds, for screen readers ("Folders"). */
  label: string;
  rows: readonly PickerListRow[];
  /** The key of the picked row, if any. */
  selected: string | undefined;
  onSelect: (key: string) => void;
  onToggle: (key: string, open: boolean) => void;
  onActivate: (key: string) => void;
  empty: ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (selected === undefined) return;
    list.current
      ?.querySelector(`[id="${CSS.escape(pickerRowId(id, selected))}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [id, selected]);
  return (
    <ul
      ref={list}
      id={id}
      role="tree"
      aria-label={label}
      className="min-h-0 flex-1 overflow-y-auto rounded-ctl border border-line bg-surface py-1 text-sm"
    >
      {rows.map((row) => {
        const picked = row.key === selected;
        const Icon = row.icon;
        return (
          <Fragment key={row.key}>
            {row.heading !== undefined && (
              <li
                role="presentation"
                className="px-3 pt-2 pb-1 text-[11px] font-medium tracking-wide text-ink-3 uppercase"
              >
                {row.heading}
              </li>
            )}
            <li
              id={pickerRowId(id, row.key)}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-selected={picked}
              aria-expanded={row.hasChildren === true ? row.open === true : undefined}
              aria-disabled={row.muted === true || undefined}
              onClick={() => {
                onSelect(row.key);
              }}
              onDoubleClick={() => {
                onActivate(row.key);
              }}
              title={`${row.label}${row.detail === undefined ? '' : ` — ${row.detail}`}${row.note === undefined ? '' : ` · ${row.note}`}`}
              style={{ paddingLeft: `${String(0.25 + row.depth)}rem` }}
              className={`flex cursor-default items-center gap-1 pr-2 ${picked ? 'bg-selected' : 'hover:bg-hover'} ${row.muted === true ? 'text-ink-3' : 'text-ink'}`}
            >
              <button
                type="button"
                tabIndex={-1}
                aria-hidden
                onClick={(event) => {
                  event.stopPropagation();
                  onToggle(row.key, row.open !== true);
                }}
                className={`grid size-6 shrink-0 place-items-center rounded-ctl text-ink-3 hover:text-ink ${row.hasChildren === true ? '' : 'invisible'}`}
              >
                <ChevronRight
                  className={`size-3.5 transition-transform motion-reduce:transition-none ${row.open === true ? 'rotate-90' : ''}`}
                  strokeWidth={2}
                />
              </button>
              <Icon
                aria-hidden
                className={`size-4 shrink-0 ${row.muted === true ? '' : 'text-accent'}`}
                strokeWidth={1.75}
              />
              <span className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pl-1">
                <span className="truncate">
                  {row.label}
                  {row.detail !== undefined && <span className="text-ink-3"> — {row.detail}</span>}
                </span>
                {row.mark}
              </span>
              {row.note !== undefined && (
                <span className="shrink-0 rounded-full bg-hover px-2 py-0.5 text-[11px] text-ink-2">
                  {row.note}
                </span>
              )}
            </li>
          </Fragment>
        );
      })}
      {rows.length === 0 && <li className="px-4 py-6 text-center text-ink-3">{empty}</li>}
    </ul>
  );
}
