// OCR's calls. On a document, run from its "OCR" section: PaperStack's own checks run first, so a
// document the person can't see, or one limited away from plugins, never gets here, and "Run OCR"
// only for someone who may edit it. `status` (a read call) answers the OCR status of the
// document's current version; `run-ocr` (a change call, "Run OCR") asks for that version to be
// read again. Both answer small plain JSON and never words. From its settings page, for the Owner
// and Admins: `languages` (a read call), the "Languages on this server" box's answer.
import {
  type CallFacts,
  GiveUp,
  type HandlerContext,
  type JsonValue,
} from '@octabyte-io/paperstack-plugin-sdk';

import { markQueued, putBack, type StatusRow, statusRowOf, versionToRead } from './ocr-status.js';
import { readTypes } from './pages.js';
import { startReadText } from './read-text.js';
import { languagesOnServer } from './languages-call.js';
import { isNoRunSkip } from './status-codes.js';
import { skippedSentence } from './status-sentences.js';

/** What `status` answers when OCR has no row for the version. */
const unread = {
  versionId: null,
  reason: null,
  missingLanguages: [],
  note: null,
  languages: [],
  pages: null,
  at: null,
  finishedAt: null,
  asked: false,
  justAdded: false,
  hasText: false,
};

/** The document a call runs on, as OCR reads it: its current version's number and file type. */
interface CallDocument {
  readonly id: string;
  readonly versionNumber: number;
  readonly mimeType: string;
  /** When the document was uploaded, its first version with it. */
  readonly createdAt: string;
  /** When the document last changed, such as by a new version. */
  readonly updatedAt: string;
}

const documentOf = async (ctx: HandlerContext, documentId: string): Promise<CallDocument> => {
  const document = await ctx.api.documents.get({ path: { id: documentId } });
  const { id, versionNumber, mimeType, createdAt, updatedAt } = document;
  return { id, versionNumber, mimeType, createdAt, updatedAt };
};

/**
 * How long after an upload OCR may not yet have written its read `waiting`: the event that starts
 * it comes a moment after the upload, so the section checks again meanwhile.
 */
const justAddedMs = 60_000;

/**
 * Whether `document`'s current version came so lately that the automatic read starting on it may
 * not be written yet: its first version when the document was uploaded, a later one when the
 * document last changed (the API gives no version's own time with the document).
 */
const justAdded = (document: CallDocument) =>
  Date.now() - Date.parse(document.versionNumber === 1 ? document.createdAt : document.updatedAt) <
  justAddedMs;

/** The OCR status of `document`'s current version, whose row is `row`, as plain JSON. */
function answerOf(document: CallDocument, row: StatusRow | undefined): JsonValue {
  const { versionNumber } = document;
  // A file OCR never reads is skipped by its type, with no row written for it.
  if (!readTypes.has(document.mimeType)) {
    return { ...unread, versionNumber, status: 'skipped', reason: 'not_supported', canRun: false };
  }
  if (row === undefined) {
    const added = justAdded(document);
    return { ...unread, versionNumber, status: 'not_read', justAdded: added, canRun: true };
  }
  return {
    versionId: row.versionId,
    versionNumber,
    status: row.status,
    reason: row.reason,
    missingLanguages: row.missingLanguages,
    note: row.note === null ? null : { code: row.note, numbers: row.noteNumbers ?? {} },
    languages: row.languages,
    pages: row.pages,
    at: row.statusAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    asked: row.asked,
    justAdded: false,
    hasText: row.textSavedAt !== null,
    canRun: !(row.status === 'skipped' && isNoRunSkip(row.reason)),
  };
}

/** The OCR status of document `documentId`'s current version, as plain JSON. */
async function statusOf(ctx: HandlerContext, documentId: string): Promise<JsonValue> {
  const document = await documentOf(ctx, documentId);
  return answerOf(document, await statusRowOf(ctx, documentId, document.versionNumber));
}

/** What `ctx.jobs.start` throws when the plugin has 1,000 runs waiting or running already. */
const tooManyRuns = 'Too many runs waiting';

/**
 * Asks for document `documentId`'s current version, as it is at the press, to be read again: gives
 * up with its sentence for a file "Run OCR" can't help, else writes it `waiting`, asked for, and
 * starts (or joins) the "Read text" run keyed by the version, answering the new status at once.
 * When no run can start, the row is put back as it was.
 */
async function runOcr(ctx: HandlerContext, documentId: string): Promise<JsonValue> {
  const document = await documentOf(ctx, documentId);
  const number = document.versionNumber;
  if (!readTypes.has(document.mimeType)) throw new GiveUp(skippedSentence('not_supported'));
  const before = await statusRowOf(ctx, documentId, number);
  if (before?.status === 'skipped' && isNoRunSkip(before.reason)) {
    throw new GiveUp(skippedSentence(before.reason));
  }
  const version = versionToRead(documentId, number, before);
  const { versionId } = version;
  await markQueued(ctx, version, before, true);
  try {
    await startReadText(ctx, { ...version, mimeType: document.mimeType, how: 'asked' });
  } catch (error) {
    await putBack(ctx, versionId, before);
    if (error instanceof Error && error.message.includes(tooManyRuns)) {
      throw new GiveUp('Too many runs waiting, try again later');
    }
    throw error;
  }
  return answerOf(document, await statusRowOf(ctx, documentId, number));
}

/** Throws unless `call` runs on a document, as the manifest's calls always do. */
function documentIdOf(call: CallFacts): string {
  if (call.where === 'settings') throw new GiveUp('This runs on a document.');
  return call.documentId;
}

/** Throws unless `call` runs from OCR's settings page. */
function onSettings(call: CallFacts): void {
  if (call.where !== 'settings') throw new GiveUp('This runs on OCR’s settings page.');
}

/** OCR's calls: two on a document, and `languages` from its settings page. */
export const calls = {
  status: async (call: CallFacts, ctx: HandlerContext) => statusOf(ctx, documentIdOf(call)),
  'run-ocr': async (call: CallFacts, ctx: HandlerContext) => runOcr(ctx, documentIdOf(call)),
  languages: async (call: CallFacts, ctx: HandlerContext) => {
    onSettings(call);
    return languagesOnServer(ctx);
  },
};
