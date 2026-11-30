'use client';

import { IconButton } from '@paperstack/ui/components/icon-button';
import { cn } from '@paperstack/ui/lib/cn';
import { Tags, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { FieldOptions } from '@/components/documents/condition-steps';
import { ConditionWalk, useConditionWalk } from '@/components/documents/condition-walk';
import {
  type ChipPart,
  FilterChips,
  useDocumentFilter,
} from '@/components/documents/document-filter';
import { FilterDropDown } from '@/components/documents/filter-drop-down';
import { TagOptions } from '@/components/tags/tag-option';
import { useTagSuggestions } from '@/components/documents/use-tag-suggestions';
import { usePhone } from '@/components/use-phone';
import { conditionChoices, conditionsFullNote, matchingFields } from '@/condition-choices';
import type { Field } from '@/field-list';
import type { FieldCondition } from '@/filter-address';
import { filterFieldKey, filterMenu, filterPlaceholder } from '@/tag-filter-field';
import { tagNameMaxLength } from '@/tag-limits';
import type { DocumentTag } from '@/tag-line';

/** A chip's menu is this wide (Tailwind's `w-72`), so it is kept inside the filter field. */
const chipMenuWidth = 288;

/**
 * The documents list's filter field: the chosen tags as colored chips and the field conditions as
 * grey chips, each with an ×, then a box suggesting, as you type, matching tags from the tag list
 * (the first under "Show documents with this tag", later ones under "Narrow down: documents must
 * have every tag") and matching fields under "Fields". ↑ and ↓ move, Enter or a click picks: a tag
 * goes into the filter; a field lists the conditions its type offers, then a value box fitting the
 * type ("is empty" and "has a value" need none), and confirming adds the condition. At the caps the
 * drop-down says so instead of offering more. A field chip's condition and value each open a small
 * menu under the chip changing just that part, as does picking a field already in the filter.
 * Backspace in the empty box takes the last chip out (tag or field condition); the clear-all ×
 * empties the whole filter. The filter itself lives in the page address, so row tag clicks and
 * links show here too. It sits on the page above the list, its drop-down and chip menus floating
 * over the page (sheets from the bottom on phones); `className` places it.
 */
export function FilterField({ className }: { className?: string }) {
  const {
    chosen,
    conditions,
    filtering,
    fields,
    users,
    me,
    choose,
    addCondition,
    changeCondition,
    remove,
    removeCondition,
    clear,
  } = useDocumentFilter();
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // Where a chip's menu sits: how far its chip is from the field's left.
  const [at, setAt] = useState<number>();
  const { tags, problem, answered } = useTagSuggestions(typed, open, chosen);
  const menu = filterMenu({ typed, chosen: chosen.length, conditions: conditions.length, tags });
  const shownConditions = conditions.map(({ condition }) => condition);
  const fieldsFull = conditionsFullNote(chosen.length, conditions.length);
  // The tags' note already says it when the filter is full of tags and conditions together.
  const fieldsNote = fieldsFull === menu.note ? undefined : fieldsFull;
  const offeredFields = fieldsFull === undefined ? matchingFields(fields, typed) : [];
  const phone = usePhone();
  const listId = useId();
  const optionId = (index: number) => `${listId}-${String(index)}`;
  const box = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);

  // The walk building a condition, handing it back to go into the filter (or change a chip's).
  const walk = useConditionWalk({
    fields,
    focus: () => box.current?.focus(),
    onDone: (condition, editing) => {
      if (editing) changeCondition(condition);
      else addCondition(condition);
      setActive(0);
      box.current?.focus();
      if (editing) setOpen(false);
    },
    onLeave: (editing) => {
      setActive(0);
      if (editing) setOpen(false);
      else box.current?.focus();
    },
  });

  const close = () => {
    setOpen(false);
    walk.stop();
  };
  const typeIn = (value: string) => {
    setTyped(value);
    setActive(0);
    setOpen(true);
    walk.stop();
  };
  const add = (tag: DocumentTag) => {
    choose(tag);
    setTyped('');
    setActive(0);
  };
  /** How far the chip on `fieldId` is from the field's left, keeping its menu inside the field. */
  const chipLeft = (fieldId: string) => {
    const chip = frame.current?.querySelector(`[data-field-chip="${fieldId}"]`);
    const field = frame.current?.getBoundingClientRect();
    if (!chip || !field) return undefined;
    const left = chip.getBoundingClientRect().left - field.left;
    return Math.max(0, Math.min(left, field.width - chipMenuWidth));
  };
  const editChip = (condition: FieldCondition, part: ChipPart) => {
    if (!walk.edit(condition, part)) return;
    setTyped('');
    setAt(chipLeft(condition.fieldId));
    setOpen(true);
  };
  const pickField = (field: Field) => {
    const inFilter = shownConditions.find((condition) => condition.fieldId === field.id);
    if (inFilter) {
      editChip(inFilter, 'condition');
      return;
    }
    walk.start(field);
    setTyped('');
    setActive(0);
  };
  const onKey = (key: string) => {
    if (walk.at && !walk.at.choice) return walk.onKey(key, typed);
    const step = filterFieldKey(key, {
      typed,
      matches: menu.tags,
      active,
      chosen,
      conditions: shownConditions,
      fields: offeredFields,
    });
    if (step.kind === 'none' || step.kind === 'create') return false;
    if (step.kind === 'move') {
      setOpen(true);
      setActive(step.active);
    } else if (step.kind === 'add') add(step.tag);
    else if (step.kind === 'pickField') pickField(step.field);
    else if (step.kind === 'remove') remove(step.tag.id);
    else if (step.kind === 'removeCondition') removeCondition(step.condition.fieldId);
    else close();
    return true;
  };
  const offered = walk.at
    ? conditionChoices(walk.at.field).length
    : menu.tags.length + offeredFields.length;
  // The option the box's keys are on: a condition while the walk lists them, else a suggestion.
  const shownActive = walk.at ? walk.active : active;
  const places = { first: 0, active, optionId, onActive: setActive };

  return (
    <div
      ref={frame}
      className={cn('relative min-w-0', className)}
      onBlur={(event) => {
        const to = event.relatedTarget;
        // A sheet opening with its box focused isn't reached by `sheet` yet, so it is found by its mark.
        const inside =
          to instanceof Element &&
          ([frame, sheet].some((part) => part.current?.contains(to)) ||
            to.closest('[data-filter-sheet]') !== null);
        if (!inside) close();
      }}
    >
      {/* A click anywhere in the field, between the chips too, lands in the box. */}
      <label className="flex h-9 items-center gap-2 rounded-ctl border border-line bg-surface pr-1 pl-3 text-sm focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/25">
        <Tags aria-hidden className="size-4 shrink-0 text-ink-3" strokeWidth={1.75} />
        <span className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
          {filtering && <FilterChips className="shrink-0" onEdit={editChip} />}
          <input
            ref={box}
            value={typed}
            maxLength={tagNameMaxLength}
            placeholder={filterPlaceholder(chosen.length + conditions.length)}
            aria-label="Filter by tag or field"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={
              open && !walk.at?.choice && shownActive < offered ? optionId(shownActive) : undefined
            }
            onFocus={() => {
              setOpen(true);
            }}
            onChange={(event) => {
              typeIn(event.target.value);
            }}
            onKeyDown={(event) => {
              if (onKey(event.key)) event.preventDefault();
            }}
            className="h-8 min-w-24 flex-1 bg-transparent outline-none placeholder:text-ink-3"
          />
        </span>
        {filtering && (
          <IconButton
            aria-label="Clear the filter"
            title="Clear the filter"
            onClick={() => {
              setTyped('');
              clear();
            }}
          >
            <X aria-hidden className="size-4" />
          </IconButton>
        )}
      </label>
      {open && (
        <FilterDropDown
          phone={phone}
          field={frame}
          sheet={sheet}
          label={walk.at?.editing ? `Change ${walk.at.field.name}` : undefined}
          at={walk.at?.editing ? at : undefined}
          onClose={close}
        >
          {walk.at ? (
            <ConditionWalk walk={walk} listId={listId} me={me} users={users} />
          ) : (
            <div id={listId} role="listbox" aria-label="Tags and fields">
              <p className="px-2.5 pt-1 pb-1.5 text-label text-ink-3">{menu.header}</p>
              <ul role="group" aria-label={menu.header}>
                <TagOptions
                  tags={menu.tags}
                  active={active}
                  optionId={optionId}
                  onActive={setActive}
                  onPick={add}
                />
              </ul>
              {answered && menu.tags.length === 0 && (
                <p className={cn('px-2.5 py-1.5', problem ? 'text-danger' : 'text-ink-3')}>
                  {problem ?? menu.note}
                </p>
              )}
              {offeredFields.length > 0 && (
                <>
                  <p className="px-2.5 pt-2 pb-1.5 text-label text-ink-3">Fields</p>
                  <ul role="group" aria-label="Fields">
                    <FieldOptions
                      fields={offeredFields}
                      places={{ ...places, first: menu.tags.length }}
                      onPick={pickField}
                    />
                  </ul>
                </>
              )}
              {fieldsNote !== undefined && (
                <>
                  <p className="px-2.5 pt-2 pb-1.5 text-label text-ink-3">Fields</p>
                  <p className="px-2.5 py-1.5 text-ink-3">{fieldsNote}</p>
                </>
              )}
            </div>
          )}
        </FilterDropDown>
      )}
    </div>
  );
}
