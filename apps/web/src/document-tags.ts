import type { Client } from 'openapi-fetch';
import type { SaveOutcome } from './document-edit';
import { Problem, refusedTexts, serverTroubleText, troubleText } from './form-problem';
import { createApiClient } from './lib/api/client';
import type { paths } from './lib/api/schema.gen';
import { randomTagColor, type TagColor, tagColorNames } from './tag-colors';
import { documentTagsMax } from './tag-limits';
import { tidyName } from './named-items';
import { createTag } from './tag-list';
import type { DocumentTag } from './tag-line';

/** One change to a document's tags, shown at once while the api saves it. */
export type TagChange = { kind: 'add'; tag: DocumentTag } | { kind: 'remove'; tag: DocumentTag };

/** How the api orders a document's tags: by name ignoring case, then by id. */
const byName = (a: DocumentTag, b: DocumentTag) => {
  const nameA = a.name.toLowerCase();
  const nameB = b.name.toLowerCase();
  if (nameA !== nameB) return nameA < nameB ? -1 : 1;
  return a.id < b.id ? -1 : 1;
};

/**
 * The tags the details panel shows: the document's tags as the api last answered, with the changes
 * still being saved (`pending`, in the order made) already applied, in the api's order. A change
 * that fails leaves `pending`, so the tag goes back to how it was.
 */
export function shownTags(
  tags: readonly DocumentTag[],
  pending: readonly TagChange[],
): DocumentTag[] {
  const shown = pending.reduce<DocumentTag[]>(
    (current, change) => [
      ...current.filter((tag) => tag.id !== change.tag.id),
      ...(change.kind === 'add' ? [change.tag] : []),
    ],
    [...tags],
  );
  return shown.sort(byName);
}

/**
 * The ids of the tags in `shown` that weren't shown `before` (none when nothing was shown before,
 * as the document was just opened): tags put on the document from elsewhere, such as a plugin
 * section's Accept, which the panel highlights for a moment. A tag added here is one of `pending`
 * when it first shows, and already shown once saved, so it never counts.
 */
export function arrivedTags(
  before: readonly string[] | undefined,
  shown: readonly DocumentTag[],
  pending: readonly TagChange[],
): string[] {
  if (before === undefined) return [];
  const addedHere = new Set(pending.map(({ tag }) => tag.id));
  return shown.filter(({ id }) => !before.includes(id) && !addedHere.has(id)).map(({ id }) => id);
}

/** Why a tag change wasn't saved, by the api's problem code; the api's own words for a full document. */
const refusals = new Map<string, string>([
  ...refusedTexts,
  ['tag_not_found', "This tag isn't available any more. It may have been deleted."],
  ['document_not_found', "This document isn't available. It may have been deleted."],
]);

/**
 * Saves one tag change on document `id` with one call: `PUT` to add, `DELETE` to remove
 * (`/api/v1/documents/:id/tags/:tagId`). Either answers the whole document, so tags a colleague
 * changed show too. A failure says which tag wasn't added or removed, and why.
 */
export async function saveTagChange(
  id: string,
  change: TagChange,
  client: Client<paths> = createApiClient(),
): Promise<SaveOutcome> {
  const params = { params: { path: { id, tagId: change.tag.id } } };
  const failed = (why: string): SaveOutcome => ({
    kind: 'failed',
    message: `'${change.tag.name}' wasn't ${change.kind === 'add' ? 'added' : 'removed'}. ${why}`,
  });
  try {
    const { data, error } = await (change.kind === 'add'
      ? client.PUT('/api/v1/documents/{id}/tags/{tagId}', params)
      : client.DELETE('/api/v1/documents/{id}/tags/{tagId}', params));
    if (data) return { kind: 'saved', document: data };
    const problem = Problem.safeParse(error).data;
    if (problem?.code === 'too_many_tags') return failed(problem.detail);
    return failed(refusals.get(problem?.code ?? '') ?? troubleText(error));
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return failed(serverTroubleText);
  }
}

/**
 * What a tag picker says when the tag list didn't answer, or refused with `body` (the flood
 * limit's wait, see `troubleText`).
 */
export const tagsUnlistedText = (body?: unknown) => `Tags couldn't be listed. ${troubleText(body)}`;

/** How many matching tags the box offers at once. */
const matchesShown = 8;

/** The tags a box offers for what is typed, or why there are none to show. */
type MatchingTags = { kind: 'found'; tags: DocumentTag[] } | { kind: 'failed'; message: string };

/**
 * The tags a box offers for what is typed (the "Add a tag…" box and the tag filter field): those
 * the tag list matches (`q`, by name A–Z; the first ones for an empty box), less those `shown`
 * already (on the document, or chosen), at most 8. Enough are asked for that 8 remain after
 * leaving out the shown ones.
 */
export async function findMatchingTags(
  typed: string,
  shown: readonly DocumentTag[],
  client: Client<paths> = createApiClient(),
): Promise<MatchingTags> {
  const q = tidyName(typed);
  try {
    const { data, error } = await client.GET('/api/v1/tags', {
      params: { query: { ...(q && { q }), limit: matchesShown + shown.length } },
    });
    if (!data) return { kind: 'failed', message: tagsUnlistedText(error) };
    const tags = data.items
      .filter((tag) => !shown.some((on) => on.id === tag.id))
      .slice(0, matchesShown)
      .map(({ id, name, color }) => ({ id, name, color }));
    return { kind: 'found', tags };
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return { kind: 'failed', message: tagsUnlistedText() };
  }
}

/**
 * The tags the box offers to add, and whether some tag (on the document or not) already has exactly
 * the typed name ignoring case; or why there are none to show.
 */
type FoundTags =
  { kind: 'found'; tags: DocumentTag[]; exact: boolean } | { kind: 'failed'; message: string };

/**
 * The tags to offer for what is typed in the "Add a tag…" box (see `findMatchingTags`), less those
 * already on the document. Whether some tag has exactly the typed name is asked of the whole
 * organization (`name`), not read from the matches, which may not reach it.
 */
export async function findTags(
  typed: string,
  onDocument: readonly DocumentTag[],
  client: Client<paths> = createApiClient(),
): Promise<FoundTags> {
  const q = tidyName(typed);
  const [matching, named] = await Promise.all([
    findMatchingTags(typed, onDocument, client),
    q
      ? client
          .GET('/api/v1/tags', { params: { query: { name: q, limit: 1 } } })
          .then(({ data, error }) => data ?? { error })
          .catch(() => ({ error: undefined }))
      : { items: [] },
  ]);
  if (matching.kind === 'failed') return matching;
  if ('error' in named) return { kind: 'failed', message: tagsUnlistedText(named.error) };
  return { ...matching, exact: named.items.length > 0 };
}

/** What ends the matches: "Create '…'" for a new name, the lock line in its place, or nothing. */
type MatchesEnd =
  | { kind: 'create'; name: string; label: string }
  | { kind: 'locked'; text: string }
  | { kind: 'none' };

/**
 * What ends the matches for `typed`: when no tag has exactly that name ignoring case (`exact`),
 * "Create '…'" for someone who may make tags (`canCreate`, `tags.create`), or a lock line saying
 * why not for someone who may only use them. Nothing for an empty box.
 */
export function matchesEnd(
  typed: string,
  { exact, canCreate }: { exact: boolean; canCreate: boolean },
): MatchesEnd {
  const name = tidyName(typed);
  if (name === '' || exact) return { kind: 'none' };
  if (!canCreate) {
    return {
      kind: 'locked',
      text: `No tag named '${name}'. Your role can use tags but not make new ones.`,
    };
  }
  return { kind: 'create', name, label: `Create '${name}'` };
}

/** The create step's name and color, as the person has them now. */
export interface NewTag {
  name: string;
  color: TagColor;
}

/**
 * The create step "Create '…'" opens: the typed `name`, and the 12 colors to choose from with one
 * already picked (by `pick`, at random unless given).
 */
export function newTagStep(
  name: string,
  pick: () => TagColor = randomTagColor,
): NewTag & { colors: readonly TagColor[] } {
  return { name, color: pick(), colors: tagColorNames };
}

/**
 * How the create step shows `step`: the live preview chip, named as the tag will be saved ("New
 * tag" while the name is blank), and whether Create is ready (a name that isn't blank).
 */
export function createStepView(step: NewTag): { preview: NewTag; ready: boolean } {
  const name = tidyName(step.name);
  return { preview: { name: name || 'New tag', color: step.color }, ready: name !== '' };
}

/**
 * What came of making a new tag: the tag to add and whether this call `created` it (not when a
 * colleague just made one with that name), or why not.
 */
type MadeTag =
  { kind: 'made'; tag: DocumentTag; created: boolean } | { kind: 'failed'; message: string };

/**
 * Makes the create step's tag (see {@link createTag}). When the name was just taken (`409
 * tag_name_taken`, perhaps by a colleague), the existing tag the api carries is used instead, with
 * no error. A failure says why the tag wasn't created.
 */
export async function makeTag(
  step: NewTag,
  client: Client<paths> = createApiClient(),
): Promise<MadeTag> {
  const outcome = await createTag(step.name, step.color, client);
  const made = ({ id, name, color }: DocumentTag, created: boolean): MadeTag => ({
    kind: 'made',
    tag: { id, name, color },
    created,
  });
  if (outcome.kind === 'saved') return made(outcome.tag, true);
  if (outcome.taken) return made(outcome.taken, false);
  return { kind: 'failed', message: `'${tidyName(step.name)}' wasn't created. ${outcome.note}` };
}

/** The "Add a tag…" box as a key meets it. */
interface TagBox {
  /** What is typed in the box. */
  typed: string;
  /** The tags offered, in order. */
  matches: readonly DocumentTag[];
  /** Whether "Create '…'" follows the matches, as the last choice. */
  creates: boolean;
  /** Which choice ↑ and ↓ moved to. */
  active: number;
  /** The tags the panel shows on the document. */
  shown: readonly DocumentTag[];
}

/** What a key in the "Add a tag…" box does. */
type TagBoxKey =
  | { kind: 'move'; active: number }
  | { kind: 'add'; tag: DocumentTag }
  | { kind: 'create' }
  | { kind: 'remove'; tag: DocumentTag }
  | { kind: 'close' }
  | { kind: 'none' };

/**
 * What `key` does in the "Add a tag…" box: ↑ and ↓ move through the matches and "Create '…'"
 * after them, Enter adds the match moved to or opens the create step, one Backspace in the empty box removes the document's last tag, Esc closes the
 * matches. Any other key just types.
 */
export function tagBoxKey(key: string, box: TagBox): TagBoxKey {
  const last = box.matches.length - (box.creates ? 0 : 1);
  switch (key) {
    case 'ArrowDown':
      return { kind: 'move', active: Math.max(0, Math.min(box.active + 1, last)) };
    case 'ArrowUp':
      return { kind: 'move', active: Math.max(box.active - 1, 0) };
    case 'Enter': {
      const tag = box.matches[box.active];
      if (tag) return { kind: 'add', tag };
      return box.creates && box.active === box.matches.length
        ? { kind: 'create' }
        : { kind: 'none' };
    }
    case 'Backspace': {
      const tag = box.typed === '' ? box.shown.at(-1) : undefined;
      return tag ? { kind: 'remove', tag } : { kind: 'none' };
    }
    case 'Escape':
      return { kind: 'close' };
    default:
      return { kind: 'none' };
  }
}

/** What the "Add a tag…" box says when the document has as many tags as it may. */
export const documentFullText = `This document has ${String(documentTagsMax)} tags, the most it can have.`;

/** How the Tags section of the details panel shows for someone, given how many tags are shown. */
export interface TagsSection {
  /** "Tags · n". */
  heading: string;
  /** Whether each tag line has its ×. */
  removable: boolean;
  /** The last line: the "Add a tag…" box (with "+ Add" by the heading), the full note, or nothing. */
  box: 'open' | 'full' | 'none';
  /** Whether the card says "No tags" (only to someone who may not add any). */
  empty: boolean;
}

/**
 * The Tags section for someone who may (`canEdit`, `documents.edit`) or may not change a document's
 * tags: with `count` tags, the box is open below 50 and says the document is full at 50; without
 * the right there is no ×, no box and no "+ Add", and "No tags" when there are none.
 */
export function tagsSection(canEdit: boolean, count: number): TagsSection {
  return {
    heading: `Tags · ${String(count)}`,
    removable: canEdit,
    box: !canEdit ? 'none' : count >= documentTagsMax ? 'full' : 'open',
    empty: !canEdit && count === 0,
  };
}

/** The note after a tag is removed, beside its Undo. */
export const removedNote = (tag: DocumentTag) => `Removed '${tag.name}'`;

/** A tag change being saved, told apart from the others by its `key`. */
interface PendingChange {
  key: number;
  change: TagChange;
}

/** What follows the last change: a removal, to undo, or why a change failed. */
type TagNote = { kind: 'removed'; tag: DocumentTag } | { kind: 'error'; message: string };

/** The tag changes made in the panel: those being saved, the "Saved" tick and the note. */
export interface TagEdits {
  /** The changes still being saved, in the order made. */
  pending: PendingChange[];
  /** The key of the last change made. */
  lastKey: number;
  /** Whether the small "Saved" tick shows. */
  saved: boolean;
  note: TagNote | undefined;
}

/** No tag changes yet. */
export const noTagEdits: TagEdits = { pending: [], lastKey: 0, saved: false, note: undefined };

/**
 * What happens to the panel's tag changes: one starts (a pick, a ×, a Backspace or Undo), the api
 * answers one, the "Saved" tick has shown long enough, or the note is put away.
 */
type TagEditEvent =
  | { type: 'start'; change: TagChange }
  | { type: 'answered'; key: number; outcome: SaveOutcome }
  | { type: 'tickShown' }
  | { type: 'noteClosed' };

/**
 * The panel's tag changes after `event`, and the change to send when one starts. A started change
 * shows at once and puts the last note away. A saved one shows the "Saved" tick, and a saved
 * removal its note with Undo; a failed one leaves, so the tag goes back, and says why.
 */
export function nextTagEdits(
  state: TagEdits,
  event: TagEditEvent,
): { state: TagEdits; send?: PendingChange } {
  switch (event.type) {
    case 'start': {
      const send = { key: state.lastKey + 1, change: event.change };
      return {
        state: { ...state, pending: [...state.pending, send], lastKey: send.key, note: undefined },
        send,
      };
    }
    case 'answered': {
      const answered = state.pending.find((edit) => edit.key === event.key);
      const pending = state.pending.filter((edit) => edit.key !== event.key);
      if (!answered) return { state };
      if (event.outcome.kind === 'failed') {
        return {
          state: {
            ...state,
            pending,
            saved: false,
            note: { kind: 'error', message: event.outcome.message },
          },
        };
      }
      const { change } = answered;
      return {
        state: {
          ...state,
          pending,
          saved: true,
          note: change.kind === 'remove' ? { kind: 'removed', tag: change.tag } : state.note,
        },
      };
    }
    case 'tickShown':
      return { state: { ...state, saved: false } };
    case 'noteClosed':
      return { state: { ...state, note: undefined } };
  }
}
