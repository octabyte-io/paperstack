'use client';

import { type ReactNode, useState } from 'react';
import { FilterButton } from '@/components/filter-button';
import { useSearchTyping } from '@/components/search/search-typing';
import { keyWordsMost } from '@paperstack/search-words';

/** The note when the search words hold as many key words as a search takes. */
export const keyWordsFullNote = `A search holds at most ${String(keyWordsMost)} key words`;

/**
 * A filter button's label: the menu's `name` alone with nothing ticked, else with the first ticked
 * choice and how many more ("Tags", "Tags: Paid", "Tags: Paid +1").
 */
function filterLabel(name: string, ticked: readonly string[]): string {
  const [first] = ticked;
  if (first === undefined) return name;
  return ticked.length === 1
    ? `${name}: ${first}`
    : `${name}: ${first} +${String(ticked.length - 1)}`;
}

/**
 * What a menu's content changes the search words with: it applies `rule` to the box text as it is
 * now (unsent typing kept), puts the result in the box and searches at once. The menu's first
 * change is a new history step, later ones while it stays open replace it.
 */
export type FilterChange = (rule: (typed: string) => string) => void;

/**
 * One button of the search page's filter row, `name` ▾, labelled with the choices ticked
 * (`ticked`) or with its own `label`, and looking active while its key holds any word (`active`). It opens a glass
 * drop-down under it (a sheet from the bottom on phones) holding `children`, then the line saying
 * some of the key's words are only in the search box (`onlyInBox`, naming them as `words`, "tag
 * words"), then "Clear" when `onClear` is given. Esc, a click outside or the phone's scrim close it.
 */
export function FilterMenu({
  name,
  label,
  ticked,
  active,
  onlyInBox,
  words,
  onClear,
  children,
}: {
  name: string;
  label?: string;
  ticked: readonly string[];
  active: boolean;
  onlyInBox: boolean;
  words: string;
  onClear?: ((typed: string) => string) | undefined;
  children: (change: FilterChange) => ReactNode;
}) {
  const { typed, search } = useSearchTyping();
  const [open, setOpen] = useState(false);
  // Whether a change was made since the menu opened: later ones replace its history step.
  const [changed, setChanged] = useState(false);

  const change: FilterChange = (rule) => {
    search(rule(typed), changed ? 'replace' : 'push');
    setChanged(true);
  };

  return (
    <FilterButton
      name={name}
      label={label ?? filterLabel(name, ticked)}
      active={active}
      open={open}
      onOpenChange={(opening) => {
        if (opening) setChanged(false);
        setOpen(opening);
      }}
    >
      {children(change)}
      {onlyInBox && (
        <p className="px-2.5 py-1.5 text-ink-3">
          Some {words} are only in the search box – edit them there.
        </p>
      )}
      {onClear && (
        <MenuClear
          onClick={() => {
            change(onClear);
          }}
        />
      )}
    </FilterButton>
  );
}

/** A filter menu's last line, "Clear" (or `label`), taking its whole filter out. */
export function MenuClear({ onClick, label = 'Clear' }: { onClick: () => void; label?: string }) {
  return (
    <div className="mt-1 border-t border-line pt-1">
      <button
        type="button"
        onClick={onClick}
        className="w-full rounded-ctl px-2.5 py-1.5 text-left text-ink-2 outline-none hover:bg-hover hover:text-ink focus-visible:bg-hover"
      >
        {label}
      </button>
    </div>
  );
}
