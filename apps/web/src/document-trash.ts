import type { Page } from './all-pages';
import type { Document, DocumentPage } from './document-list';
import { Problem, refusedTexts, troubleText } from './form-problem';

/**
 * A list after the document `id` left it (moved to the trash, or restored from it): its row
 * leaves, the rest and the cursor stay.
 */
export function withoutDocument<Item extends { id: string }>(
  shown: Page<Item>,
  id: string,
): Page<Item> {
  return { ...shown, items: shown.items.filter((item) => item.id !== id) };
}

/** True when `a` comes before `b` in the api's order: newest upload first, then by id, highest first. */
const comesBefore = (a: Document, b: Document) =>
  a.createdAt === b.createdAt ? a.id > b.id : a.createdAt > b.createdAt;

/**
 * The list after `document` was restored: it returns to its old place among the rows shown, as the
 * api would list it. When that place is past the last row shown and more pages remain, it stays out:
 * "Show more" brings it in its place. Upload times come as UTC ISO text, which sorts in time order.
 */
export function withRestored(shown: DocumentPage, document: Document): DocumentPage {
  const others = shown.items.filter((item) => item.id !== document.id);
  const at = others.findIndex((item) => comesBefore(document, item));
  if (at === -1) {
    return { ...shown, items: shown.nextCursor === null ? [...others, document] : others };
  }
  return { ...shown, items: [...others.slice(0, at), document, ...others.slice(at)] };
}

/** The words of Move to trash's in-panel confirm. */
export const moveToTrashConfirm = {
  ask: 'Move to trash',
  question: 'Move this document to the trash?',
  confirm: 'Move to trash',
  back: 'Keep it',
} as const;

/**
 * What came of asking to move a document to the trash: done; gone (it no longer exists, so its row
 * leaves anyway); or not done, with why.
 */
export type MoveToTrashOutcome =
  { kind: 'trashed' } | { kind: 'gone'; note: string } | { kind: 'failed'; note: string };

/** What came of Undo or Restore: restored, or not, with why. */
export type RestoreOutcome = { kind: 'restored' } | { kind: 'failed'; note: string };

/** What a refusal by the role or the level says. */
const refusalText = new Map<string, string>(refusedTexts);

/** The api's problem code in `body`, or '' when it has none (or the api didn't answer). */
const codeOf = (body: unknown) => Problem.safeParse(body).data?.code ?? '';

/**
 * Turns the answer to one trash action (its status and body; status 0 when the api didn't answer)
 * into what the page does next: `done` on 204; the outcome `refusals` gives for the problem code,
 * when it has one; else `failed`, with why (the role or level may not, or the server had trouble).
 */
function trashActionOutcome<Outcome>(
  status: number,
  body: unknown,
  done: Outcome,
  failed: (why: string) => Outcome,
  refusals = new Map<string, Outcome>(),
): Outcome {
  if (status === 204) return done;
  const code = codeOf(body);
  return refusals.get(code) ?? failed(refusalText.get(code) ?? troubleText(body));
}

const unavailableText = "This document isn't available. It may have been deleted.";
const notInTrashText = "This document isn't in the trash any more.";

/** Turns the answer to `DELETE /api/v1/documents/:id` into what the Documents page does next. */
export const moveToTrashOutcome = (status: number, body: unknown): MoveToTrashOutcome =>
  trashActionOutcome<MoveToTrashOutcome>(
    status,
    body,
    { kind: 'trashed' },
    (why) => ({ kind: 'failed', note: `Not moved to the trash. ${why}` }),
    new Map([['document_not_found', { kind: 'gone', note: unavailableText }]]),
  );

const notRestored = (why: string): RestoreOutcome => ({
  kind: 'failed',
  note: `Not restored. ${why}`,
});

/**
 * Turns the answer to `POST /api/v1/trash/:id/restore` into what the Documents page (Undo) or the
 * Trash page (Restore) does next.
 */
export const restoreOutcome = (status: number, body: unknown): RestoreOutcome =>
  trashActionOutcome(
    status,
    body,
    { kind: 'restored' },
    notRestored,
    new Map([['document_not_found', notRestored(notInTrashText)]]),
  );

/**
 * What came of Delete for good: done; gone (it is no longer in the trash, so its row leaves
 * anyway); or not done, with why.
 */
export type DeleteForGoodOutcome =
  { kind: 'deleted' } | { kind: 'gone'; note: string } | { kind: 'failed'; note: string };

/** Turns the answer to `DELETE /api/v1/trash/:id` into what the Trash page does next. */
export const deleteForGoodOutcome = (status: number, body: unknown): DeleteForGoodOutcome =>
  trashActionOutcome<DeleteForGoodOutcome>(
    status,
    body,
    { kind: 'deleted' },
    (why) => ({ kind: 'failed', note: `Not deleted. ${why}` }),
    new Map([['document_not_found', { kind: 'gone', note: notInTrashText }]]),
  );

/** What came of Empty trash: done, or not, with why. */
export type EmptyTrashOutcome = { kind: 'emptied' } | { kind: 'failed'; note: string };

/** Turns the answer to `DELETE /api/v1/trash` into what the Trash page does next. */
export const emptyTrashOutcome = (status: number, body: unknown): EmptyTrashOutcome =>
  trashActionOutcome<EmptyTrashOutcome>(status, body, { kind: 'emptied' }, (why) => ({
    kind: 'failed',
    note: `The trash wasn't emptied. ${why}`,
  }));
