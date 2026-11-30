'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { cn } from '@paperstack/ui/lib/cn';
import { useRouter } from 'next/navigation';
import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { ChipRemove, ConditionChip } from '@/components/documents/condition-chip';
import { TagChip } from '@/components/tags/tag-chip';
import { choiceOf, conditionChoices, conditionsFullNote } from '@/condition-choices';
import { type ChipParts, chipParts, chipText, type ValuePiece } from '@/field-chip';
import type { Field } from '@/field-list';
import { type FieldCondition, filterAddress, withoutCondition } from '@/filter-address';
import { type BadIds, type DroppedPart, droppedNote, withoutBadIds } from '@/filter-drop';
import { hasOptions } from '@/field-list';
import { filterAfterChoosing, withoutFilterTag } from '@/tag-filter';
import type { DocumentTag } from '@/tag-line';
import type { ListedUser } from '@/user-list';

/** A field condition with what its chip reads. */
interface ShownCondition {
  condition: FieldCondition;
  /** The chip's words, naming the field as the field list names it now. */
  text: string;
  /** The same words in parts, each of which can be changed on its own. */
  parts: ChipParts;
}

/** The documents list's filter (tags and field conditions), as the page's parts use it. */
interface DocumentFilter {
  /** The tags the list is filtered by, in order; none when unfiltered. */
  chosen: readonly DocumentTag[];
  /** The field conditions the list is filtered by, in order, with their chips' words. */
  conditions: readonly ShownCondition[];
  /** Whether anything is in the filter, a tag or a field condition. */
  filtering: boolean;
  /**
   * Adds a tag to the filter; a tag already in it changes nothing, and a full filter only says
   * so.
   */
  choose: (tag: DocumentTag) => void;
  /** Takes a tag out of the filter. */
  remove: (tagId: string) => void;
  /** The organization's fields, in order, to build conditions on. */
  fields: readonly Field[];
  /** The organization's users (deactivated ones too) the filter's conditions name. */
  users: readonly ListedUser[];
  /** The signed-in user, offered first as "Me" in user conditions; none when unknown. */
  me: ListedUser | undefined;
  /**
   * Adds a condition to the filter, in place of any on the same field; a full filter only says
   * so.
   */
  addCondition: (condition: FieldCondition) => void;
  /** Puts `condition` in place of the one on its field, where that one stands in the filter. */
  changeCondition: (condition: FieldCondition) => void;
  /** Takes the condition on field `fieldId` out of the filter. */
  removeCondition: (fieldId: string) => void;
  /** Takes every tag and field condition out of the filter. */
  clear: () => void;
  /**
   * Drops the parts the api says it has nothing for any more (`404 tag_not_found`,
   * `field_not_found`, `option_not_found` or `user_not_found`), saying so.
   */
  dropMissing: (bad: BadIds) => void;
  /** How many times the filter changed on this page, at once (before the list loads again). */
  changes: number;
}

const unfiltered: DocumentFilter = {
  chosen: [],
  conditions: [],
  filtering: false,
  choose: () => undefined,
  remove: () => undefined,
  fields: [],
  users: [],
  me: undefined,
  addCondition: () => undefined,
  changeCondition: () => undefined,
  removeCondition: () => undefined,
  clear: () => undefined,
  dropMissing: () => undefined,
  changes: 0,
};

const DocumentFilterContext = createContext<DocumentFilter>(unfiltered);

/** The filter of the documents list the component sits in. */
export const useDocumentFilter = (): DocumentFilter => useContext(DocumentFilterContext);

/** The filter's note, for the line above the list to show. */
const NoteContext = createContext<string | undefined>(undefined);

/** Every name the page shows of `tags`, `fields` and their options, by id. */
const namesOf = (tags: readonly DocumentTag[], fields: readonly Field[]) =>
  new Map([
    ...tags.map(({ id, name }) => [id, name] as const),
    ...fields.map(({ id, name }) => [id, name] as const),
    ...fields.flatMap((field) =>
      hasOptions(field) ? field.options.map(({ id, name }) => [id, name] as const) : [],
    ),
  ]);

/**
 * The filter of the documents list inside it, kept in the page address (`?tag=<id>`,
 * `?field=<fieldId>:<condition>:<value>`): changing it goes to the new address, which loads the
 * list again. `chosen` are the tags the address names that exist, and `conditions` the field
 * conditions it names, their chips naming fields from `fields` (the organization's field list) and
 * users from `users` (the organization's users, deactivated ones too); `me` is the signed-in
 * user, whom user conditions offer first.
 * `dropped` are the parts of the address the api has nothing for any more (deleted tags and
 * fields, removed options, unknown users), which leave the address at once, with a note.
 * `linkNote` says the address named more than a filter can have; those parts leave the address
 * too, as do parts it couldn't read. Every change is counted at once, so the list drops its
 * selection before it loads again. The note stays across the reload a change makes (the list
 * itself starts afresh), and names the tags, fields and options it remembers from earlier on the
 * page.
 */
export function FilterProvider({
  chosen,
  conditions,
  fields,
  users = [],
  me,
  dropped,
  linkNote,
  children,
}: {
  chosen: DocumentTag[];
  dropped: readonly DroppedPart[];
  conditions: FieldCondition[];
  fields: readonly Field[];
  users?: readonly ListedUser[] | undefined;
  me?: ListedUser | undefined;
  linkNote?: string | undefined;
  children: ReactNode;
}) {
  const router = useRouter();
  const [shownNote, setShownNote] = useState<string | undefined>();
  // The parts this page dropped since the filter last changed, for the note.
  const [droppedHere, setDroppedHere] = useState<readonly DroppedPart[]>([]);
  const [changes, setChanges] = useState(0);
  const chosenIds = useMemo(() => chosen.map(({ id }) => id), [chosen]);
  const shownNames = useMemo(() => namesOf(chosen, fields), [chosen, fields]);
  // Tags, fields and options seen on this page, so a note can name one that went missing since:
  // whenever the names shown change, the ones shown before are kept.
  const [seen, setSeen] = useState<ReadonlyMap<string, string>>(shownNames);
  const [namesBefore, setNamesBefore] = useState(shownNames);
  if (namesBefore !== shownNames) {
    setNamesBefore(shownNames);
    setSeen((last) => new Map([...last, ...namesBefore]));
  }

  // The address names only the filter in use: no missing tags, nothing over the caps, nothing
  // unreadable.
  useEffect(() => {
    const tidy = filterAddress(window.location.href, { tagIds: chosenIds, conditions });
    if (tidy !== window.location.pathname + window.location.search) {
      window.history.replaceState(null, '', tidy);
    }
  }, [chosenIds, conditions]);

  const filter = useMemo<DocumentFilter>(() => {
    const go = (
      tagIds: readonly string[],
      kept: FieldCondition[],
      tags: readonly DocumentTag[],
    ) => {
      setSeen((last) => new Map([...last, ...tags.map(({ id, name }) => [id, name] as const)]));
      setShownNote(undefined);
      setDroppedHere([]);
      setChanges((last) => last + 1);
      router.push(filterAddress(window.location.href, { tagIds: [...tagIds], conditions: kept }));
    };
    return {
      chosen,
      conditions: conditions.map((condition) => ({
        condition,
        text: chipText(fields, condition, users),
        parts: chipParts(fields, condition, users),
      })),
      filtering: chosen.length > 0 || conditions.length > 0,
      changes,
      choose: (tag) => {
        const next = filterAfterChoosing(chosenIds, tag.id, conditions.length);
        if (next.kind === 'full') setShownNote(next.note);
        if (next.kind === 'changed') go(next.tagIds, conditions, [...chosen, tag]);
      },
      remove: (tagId) => {
        go(withoutFilterTag(chosenIds, tagId), conditions, chosen);
      },
      fields,
      users,
      me,
      addCondition: (condition) => {
        const kept = withoutCondition({ tagIds: chosenIds, conditions }, condition.fieldId);
        const full = conditionsFullNote(chosenIds.length, kept.conditions.length);
        if (full === undefined) go(chosenIds, [...kept.conditions, condition], chosen);
        else setShownNote(full);
      },
      changeCondition: (changed) => {
        const kept = conditions.map((condition) =>
          condition.fieldId === changed.fieldId ? changed : condition,
        );
        go(chosenIds, kept, chosen);
      },
      removeCondition: (fieldId) => {
        const kept = withoutCondition({ tagIds: chosenIds, conditions }, fieldId);
        go(kept.tagIds, kept.conditions, chosen);
      },
      clear: () => {
        go([], [], chosen);
      },
      dropMissing: (bad) => {
        const next = withoutBadIds({ tagIds: chosenIds, conditions }, bad);
        if (next.dropped.length === 0) return;
        setShownNote(undefined);
        setDroppedHere((last) => [...last, ...next.dropped]);
        setChanges((last) => last + 1);
        router.replace(filterAddress(window.location.href, next.filter));
      },
    };
  }, [chosen, chosenIds, conditions, fields, users, me, router, changes]);

  const note =
    shownNote ??
    droppedNote([...droppedHere, ...dropped], new Map([...seen, ...shownNames])) ??
    linkNote;
  return (
    <DocumentFilterContext.Provider value={filter}>
      <NoteContext.Provider value={note}>{children}</NoteContext.Provider>
    </DocumentFilterContext.Provider>
  );
}

/** The × of a chip taking `name` out of the filter. */
const removeFromFilter = (name: string, onClick: () => void) => ({
  label: `Remove ${name} from the filter`,
  title: 'Remove from the filter',
  onClick,
});

/** The part of a field chip that can be changed on its own: its condition or its value. */
export type ChipPart = 'condition' | 'value';

/**
 * A chip's value as it shows, piece by piece: a deactivated user greyed, with "Deactivated" on
 * hover and for screen readers (a chip is a tight spot).
 */
function ChipValue({ pieces }: { pieces: readonly ValuePiece[] }) {
  return pieces.map(({ text, deactivated }, index) => (
    <Fragment key={index}>
      {deactivated ? (
        <span title="Deactivated" className="text-ink-3">
          {text}
          <span className="sr-only"> (deactivated)</span>
        </span>
      ) : (
        text
      )}
    </Fragment>
  ));
}

/**
 * One part of a field chip: a button opening that part's menu (`onClick`, named `name` for screen
 * readers) when it can be changed, else plain words.
 */
function ChipPartButton({
  text,
  name,
  onClick,
}: {
  text: ReactNode;
  name: string;
  onClick: (() => void) | undefined;
}) {
  if (!onClick) return <span>{text}</span>;
  return (
    <button
      type="button"
      aria-label={name}
      aria-haspopup="listbox"
      onMouseDown={(event) => {
        event.preventDefault(); // Keeps the focus where it is.
      }}
      onClick={onClick}
      className="-mx-0.5 rounded-sm px-0.5 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/50"
    >
      {text}
    </button>
  );
}

/**
 * The filter as chips, each with an × taking it out: the chosen tags in their colors, then each
 * field condition as a neutral grey chip in plain words ("Vendor is Acme"). With `onEdit`, a field
 * chip's condition ("is") and value ("Acme") are buttons, each changing just that part.
 */
export function FilterChips({
  className,
  onEdit,
}: {
  className?: string;
  onEdit?: (condition: FieldCondition, part: ChipPart) => void;
}) {
  const { chosen, conditions, fields, remove, removeCondition } = useDocumentFilter();
  /** What opens the menu of `part` of `condition`'s chip, if that part can be changed. */
  const editing = (condition: FieldCondition, part: ChipPart) => {
    const field = fields.find(({ id }) => id === condition.fieldId);
    if (!onEdit || !field || conditionChoices(field).length === 0) return undefined;
    const takes = choiceOf(field, condition)?.takes;
    if (part === 'value' && (takes === undefined || takes === 'nothing')) return undefined;
    return () => {
      onEdit(condition, part);
    };
  };
  return (
    <ul aria-label="Filtered by" className={cn('flex items-center gap-1.5', className)}>
      {chosen.map((tag) => (
        <li key={tag.id} className="inline-flex items-center">
          <TagChip name={tag.name} color={tag.color} className="pr-0.5">
            <ChipRemove
              {...removeFromFilter(tag.name, () => {
                remove(tag.id);
              })}
            />
          </TagChip>
        </li>
      ))}
      {conditions.map(({ condition, text, parts }) => (
        <li key={condition.fieldId} className="inline-flex items-center">
          <ConditionChip
            text={text}
            data-field-chip={condition.fieldId}
            className="max-w-64 shrink-0"
            remove={removeFromFilter(text, () => {
              removeCondition(condition.fieldId);
            })}
          >
            {parts.name}{' '}
            <ChipPartButton
              text={parts.said}
              name={`Change the condition of ${parts.name}`}
              onClick={editing(condition, 'condition')}
            />
            {parts.pieces !== undefined && (
              <>
                {' '}
                <ChipPartButton
                  text={<ChipValue pieces={parts.pieces} />}
                  name={`Change the value of ${parts.name}`}
                  onClick={editing(condition, 'value')}
                />
              </>
            )}
          </ConditionChip>
        </li>
      ))}
    </ul>
  );
}

/** The note above the list when part of a link was left out; nothing otherwise. */
export function FilterNote() {
  const note = useContext(NoteContext);
  if (note === undefined) return null;
  return (
    <div className="px-4 pt-4 sm:px-5">
      <Alert tone="info" title={note} />
    </div>
  );
}

/**
 * What a filtered list shows when nothing matches: "No documents have all these tags" for tags
 * alone, "No documents match these filters" once a field condition is in the filter; then the
 * chips, and a button going back to the whole list.
 */
export function NoMatches() {
  const { conditions, clear } = useDocumentFilter();
  const byFields = conditions.length > 0;
  return (
    <div className="grid place-items-center gap-3 px-6 py-16 text-center">
      <p className="font-medium">
        {byFields ? 'No documents match these filters' : 'No documents have all these tags'}
      </p>
      <FilterChips className="flex-wrap justify-center" />
      <button type="button" onClick={clear} className="font-medium text-accent hover:underline">
        {byFields ? 'Clear filters' : 'Clear the filter'}
      </button>
    </div>
  );
}
