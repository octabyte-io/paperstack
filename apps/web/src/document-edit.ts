import type { Client } from 'openapi-fetch';
import { formatNumber } from './number-format';
import type { Document } from './document-list';
import {
  documentNotAvailableText,
  folderNotAvailableText,
  Problem,
  rateLimitedText,
  refusedTexts,
} from './form-problem';
import { createApiClient } from './lib/api/client';
import type { operations, paths } from './lib/api/schema.gen';
import { type LosingDocument, losingAccessOf } from './move-trim';
import { formatMoment, type ViewerPlace } from './time-format';

/** A document detail edited in place in the details panel. */
export type EditableField = 'title' | 'fileName' | 'description';

/** The longest description the api keeps, in characters. */
const descriptionMaxLength = 2000;

/** An edit as `PATCH /api/v1/documents/:id` takes it: only the fields that change. */
export type DocumentEdit =
  operations['updateDocument']['requestBody']['content']['application/json'];

/** Where one in-place field is: shown as text, open as a box, or being saved. */
export type InPlace =
  | { kind: 'showing' }
  | { kind: 'editing'; draft: string; problem?: string }
  | { kind: 'saving'; draft: string };

/** What happens to an in-place field: clicked, typed in, saved (Enter or clicking away) or cancelled (Esc), then the api's answer. */
export type InPlaceEvent =
  | { type: 'open' }
  | { type: 'type'; draft: string }
  | { type: 'commit' }
  | { type: 'cancel' }
  | { type: 'saved' }
  | { type: 'failed'; message: string };

/** What comes of an event: the field's next state, and the edit to send when there is one. */
export interface InPlaceStep {
  state: InPlace;
  send?: DocumentEdit;
}

/** A key pressed in an in-place box, and whether Ctrl or ⌘ was held. */
interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
}

/**
 * What a key does in an in-place box: Esc cancels; Enter saves, except in the description, where
 * Enter adds a line and Ctrl/⌘+Enter saves.
 */
export function keyAction(press: KeyPress, field: EditableField): 'commit' | 'cancel' | undefined {
  if (press.key === 'Escape') return 'cancel';
  if (press.key !== 'Enter') return undefined;
  if (field !== 'description' || press.ctrlKey || press.metaKey) return 'commit';
  return undefined;
}

/**
 * What shows, locked, after the file name box: the extension, the last dot and what follows,
 * unless that dot starts the name (`.bashrc`), as the api splits a title from an uploaded file
 * name. Empty when there is none.
 */
export function lockedTail(document: Document): string {
  const dot = document.fileName.lastIndexOf('.');
  return dot > 0 ? document.fileName.slice(dot) : '';
}

/** What the box holds when it opens: the title or description, or the file name without its extension. */
function draftOf(document: Document, field: EditableField): string {
  if (field !== 'fileName') return document[field];
  return document.fileName.slice(0, document.fileName.length - lockedTail(document).length);
}

type EditOutcome = { problem: string } | { send?: DocumentEdit };

/** The title edit a draft makes: a problem to show, nothing when unchanged, or the change to send. */
function titleEdit(document: Document, draft: string): EditOutcome {
  const title = draft.trim();
  if (title === '') return { problem: "The title can't be empty" };
  return title === document.title ? {} : { send: { title } };
}

/**
 * The file name edit a draft makes, its locked extension put back and normalized as the api does.
 * Slashes are refused here so the person can fix them before anything is sent.
 */
function fileNameEdit(document: Document, draft: string): EditOutcome {
  const stem = draft.trim();
  if (stem === '') return { problem: "The file name can't be empty" };
  if (/[/\\]/.test(stem)) return { problem: "A file name can't contain / or \\" };
  const fileName = `${stem}${lockedTail(document)}`.normalize('NFC');
  return fileName === document.fileName ? {} : { send: { fileName } };
}

/** How many characters `text` has, counted in code points as the api counts them (an emoji is one). */
const lengthOf = (text: string) => Array.from(text).length;

/**
 * The description edit a draft makes, its line breaks and spaces kept as written. A box left blank
 * clears the description (empty text, never null).
 */
function descriptionEdit(document: Document, draft: string): EditOutcome {
  const description = draft.trim() === '' ? '' : draft;
  if (lengthOf(description) > descriptionMaxLength) {
    return {
      problem: `The description can be at most ${formatNumber(descriptionMaxLength)} characters`,
    };
  }
  return description === document.description ? {} : { send: { description } };
}

const edits = { title: titleEdit, fileName: fileNameEdit, description: descriptionEdit };

/** From how many characters the description box shows its counter. */
const counterFrom = 1800;

/** The description box's character counter ("1,850 / 2,000"), shown only near the limit. */
export function descriptionCounter(draft: string): { text: string; over: boolean } | undefined {
  const length = lengthOf(draft);
  if (length < counterFrom) return undefined;
  return {
    text: `${formatNumber(length)} / ${formatNumber(descriptionMaxLength)}`,
    over: length > descriptionMaxLength,
  };
}

/** How many lines a description shows before "Show more". */
const descriptionLines = 4;

/** About how many characters fit on one line of the details panel, to tell when lines wrap. */
const charactersPerLine = 48;

/**
 * How the details panel shows a description: "+ Add a description" when empty for someone who may
 * edit, nothing when empty for someone who may not, else the text, cut to 4 lines with "Show more"
 * when it runs longer (counting the lines that wrap in the panel).
 */
export function shownDescription(
  description: string,
  canEdit: boolean,
): { kind: 'add' } | { kind: 'none' } | { kind: 'text'; long: boolean; editable: boolean } {
  if (description === '') return { kind: canEdit ? 'add' : 'none' };
  const lines = description
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / charactersPerLine)), 0);
  return { kind: 'text', long: lines > descriptionLines, editable: canEdit };
}

const showing: InPlace = { kind: 'showing' };

/** The next state of `field` of `document` after `event`. */
export function nextInPlace(
  state: InPlace,
  event: InPlaceEvent,
  document: Document,
  field: EditableField,
): InPlaceStep {
  switch (event.type) {
    case 'open':
      return { state: { kind: 'editing', draft: draftOf(document, field) } };
    case 'type':
      return { state: state.kind === 'editing' ? { kind: 'editing', draft: event.draft } : state };
    case 'cancel':
      return { state: state.kind === 'editing' ? showing : state };
    case 'saved':
      return { state: showing };
    case 'failed':
      return {
        state:
          state.kind === 'saving' ? { ...state, kind: 'editing', problem: event.message } : state,
      };
    case 'commit': {
      if (state.kind !== 'editing') return { state };
      const edit = edits[field](document, state.draft);
      if ('problem' in edit) return { state: { ...state, problem: edit.problem } };
      if (!edit.send) return { state: showing };
      return { state: { kind: 'saving', draft: state.draft }, send: edit.send };
    }
  }
}

/** How saving an edit ended: the document as saved, or why it wasn't. */
export type SaveOutcome =
  { kind: 'saved'; document: Document } | { kind: 'failed'; message: string };

const serverTrouble =
  "The change wasn't saved: PaperStack's server had a problem. Try again in a moment.";

const messages = new Map<string, string>([
  ...refusedTexts,
  ['document_not_found', documentNotAvailableText],
  ['folder_not_found', folderNotAvailableText],
]);

/**
 * Saves `edit` (only the changed fields) on document `id` (`PATCH /api/v1/documents/:id`). A
 * refused field says the api's reason; other problems are told apart by their stable `code`. In
 * the browser the client is the shared browser-side one, which soft-refreshes the page on
 * `not_allowed` or `level_too_low`.
 */
export async function saveEdit(
  id: string,
  edit: DocumentEdit,
  client: Client<paths> = createApiClient(),
): Promise<SaveOutcome> {
  const outcome = await sendEdit(id, edit, client);
  // Only a move can take people off a document: an edit without one never answers it.
  return outcome.kind === 'losesAccess' ? { kind: 'failed', message: serverTrouble } : outcome;
}

/**
 * What came of moving a document: as {@link SaveOutcome}, or, for a limited document, the people
 * the move would take off it (`409 people_would_lose_access`), to warn about before moving anyway.
 */
export type MoveOutcome = SaveOutcome | { kind: 'losesAccess'; losing: LosingDocument[] };

/**
 * Moves document `id` into folder `folderId` (the top when `null`) as {@link saveEdit} saves an
 * edit; with `trimAccess`, even when that takes people off its list.
 */
export const moveDocument = (
  id: string,
  folderId: string | null,
  trimAccess = false,
  client: Client<paths> = createApiClient(),
): Promise<MoveOutcome> => sendEdit(id, { folderId, ...(trimAccess && { trimAccess }) }, client);

/** Sends `edit` on document `id` (`PATCH /api/v1/documents/:id`), reading the answer. */
async function sendEdit(
  id: string,
  edit: DocumentEdit,
  client: Client<paths>,
): Promise<MoveOutcome> {
  try {
    const { data, error } = await client.PATCH('/api/v1/documents/{id}', {
      params: { path: { id } },
      body: edit,
    });
    if (data) return { kind: 'saved', document: data };
    const losing = losingAccessOf(error);
    if (losing) return { kind: 'losesAccess', losing };
    const problem = Problem.safeParse(error).data;
    const rateLimited = rateLimitedText(error);
    const message =
      problem?.errors?.[0]?.message ??
      (problem?.code === 'more_people_would_see' ? problem.detail : undefined) ??
      messages.get(problem?.code ?? '') ??
      (rateLimited === undefined ? undefined : `The change wasn't saved. ${rateLimited}`);
    return { kind: 'failed', message: message ?? serverTrouble };
  } catch {
    // No answer (network failure, or a body that isn't JSON).
    return { kind: 'failed', message: serverTrouble };
  }
}

/**
 * "Edited <when> by <who>" for a document whose details were changed since its upload (`full` is
 * the moment in full, for a tooltip); nothing for one never changed.
 */
export function editedLine(
  document: Document,
  now: Date,
  place?: ViewerPlace,
): { text: string; full: string } | undefined {
  if (document.updatedAt === document.createdAt) return undefined;
  const { label, full } = formatMoment(document.updatedAt, now, place);
  const when = label.replace(/^(Just now|Today|Yesterday)/, (word) => word.toLowerCase());
  return { text: `Edited ${when} by ${document.updatedBy.name}`, full };
}
