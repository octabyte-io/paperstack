import type { Document } from './document-list';
import { isLevelTooLow, isNotAllowed } from './lib/api/not-allowed';
import { isSessionEnded } from './lib/api/session-ended';
import {
  type DuplicateMatch,
  DuplicatesAnswer,
  type FileFacts,
  refusalMessage,
  savedDocument,
  uploadFailure,
  type UploadOutcome,
} from './upload-answer';
import type { UploadLimits } from './upload-limits';
import type { HandedOver } from './upload-line';
import { type SentencePart, versionLabel } from './upload-panel-view';
import { offers, savedSameFile, type VersionWarning, versionWarning } from './version-duplicate';

// The "Upload new version" pop-up's rules: the file picked and checked for being a Duplicate, the
// Change note, sending it with progress, failing (with or without Retry) and closing once it
// worked. Plain TypeScript, with no browser or React: the pop-up's hook checks and sends what these
// rules ask for and tells them how it went.

/** What the pop-up holds while open: the document, the install's limits, the note and the file. */
interface Open {
  documentId: string;
  limits: UploadLimits;
  /** The Change note as typed, on one line. */
  note: string;
  /** The file is sent although it is a Duplicate, so the reply's matches are not shown again. */
  anyway?: true;
}

/** What the check of the picked file (is it a Duplicate?) has found so far. */
interface Check {
  /** The check still runs. */
  checking?: true;
  /** Upload was pressed while the check ran: the file is sent once the check names no match. */
  waiting?: true;
  /** The file is a Duplicate: what the pop-up says about it, and what it offers. */
  warning?: VersionWarning;
}

/** The pop-up: closed, choosing what to send, sending it, or failed to. */
export type VersionUpload<F extends FileFacts = FileFacts> =
  | { state: 'closed' }
  | (Open &
      Check & {
        state: 'choosing';
        file?: F | undefined;
        /** Why the picked file can't be uploaded, when it can't. */
        problem?: string | undefined;
      })
  | (Open & { state: 'sending'; file: F; sent: number })
  | (Open & { state: 'failed'; file: F; message: string; canRetry: boolean });

/** What happens in the pop-up, in the person's words or the browser's. */
export type VersionUploadEvent<F extends FileFacts = FileFacts> =
  | { type: 'opened'; documentId: string; limits: UploadLimits }
  | { type: 'picked'; file: F }
  /** The check of `file` ended: its matches, or nothing when it couldn't run. */
  | { type: 'checked'; file: F; duplicateOf: readonly DuplicateMatch[] | undefined }
  | { type: 'uploadedAnyway' }
  /** Restore vN, offered when the file is the same as an older version of this document. */
  | { type: 'restoreChosen' }
  | { type: 'warningCancelled' }
  | { type: 'noted'; note: string }
  | { type: 'uploaded' }
  | { type: 'progress'; sent: number }
  | { type: 'finished'; outcome: UploadOutcome }
  | { type: 'cancelled' }
  | { type: 'retried' }
  | { type: 'closed' };

/** A document once its new version is saved, with the words of the toast saying so. */
export interface SavedVersion {
  document: Document;
  toast: string;
  /** "Same file as v1.": when the api's reply named a match the check before sending missed. */
  sameFile?: SentencePart[];
}

/**
 * The pop-up after an event, and what must happen now: the file to check for being a Duplicate,
 * the file and note to send to the document, the older version to restore instead (Restoring a
 * version), stopping the upload under way, handing the upload under way (how much is sent, the
 * limits that word its refusals, and whether it goes anyway) to the upload panel as the pop-up
 * closes, the document once its new version is saved (with the toast's words), going to
 * sign-in (the session ended) or
 * soft-refreshing the page (the role changed).
 */
export interface VersionUploadChange<F extends FileFacts = FileFacts> {
  upload: VersionUpload<F>;
  check?: F;
  send?: { documentId: string; file: F; note: string };
  restore?: { documentId: string; number: number };
  stop?: true;
  handOver?: HandedOver<F> & { documentId: string; note: string };
  uploaded?: SavedVersion;
  signIn?: true;
  refresh?: true;
}

export const closedUpload: VersionUpload<never> = { state: 'closed' };

/** The most characters a Change note may have, counted as the api counts them. */
const noteMaxLength = 255;
/** From how many characters the note shows its counter. */
const counterFrom = 225;

/** How many characters `text` has, in code points as the api counts them (an emoji is one). */
const lengthOf = (text: string) => Array.from(text).length;

/** The note as it is sent: without the spaces around it. */
const sentNote = (note: string) => note.trim();

/** The note on one line: line breaks, tabs and other control characters become one space. */
const oneLine = (note: string) => note.replace(/\p{Cc}+/gu, ' ');

/** The note's character counter ("230 / 255"), shown only near the limit; red when over it. */
export function noteCounter(note: string): { text: string; over: boolean } | undefined {
  const length = lengthOf(sentNote(note));
  if (length < counterFrom) return undefined;
  return { text: `${String(length)} / ${String(noteMaxLength)}`, over: length > noteMaxLength };
}

/** The pop-up while choosing, with a file picked. */
type Picked<F extends FileFacts> = Extract<VersionUpload<F>, { state: 'choosing' }> & { file: F };

/** Whether a file is picked that may be sent, with a note that fits. */
const canSend = <F extends FileFacts>(upload: VersionUpload<F>): upload is Picked<F> =>
  upload.state === 'choosing' &&
  upload.file !== undefined &&
  upload.problem === undefined &&
  lengthOf(sentNote(upload.note)) <= noteMaxLength;

/**
 * Whether Upload may be pressed: a file is picked that can be uploaded, with a note that fits, and
 * it is not a Duplicate (its check may still run: Upload then waits for it).
 */
export function canUpload<F extends FileFacts>(upload: VersionUpload<F>): upload is Picked<F> {
  return canSend(upload) && upload.warning === undefined;
}

/** The toast's words once version `document` is saved: "Version 2 uploaded". */
const versionToast = (document: Document) => `Version ${String(document.versionNumber)} uploaded`;

/** Starts sending the file and note `upload` holds. */
function sending<F extends FileFacts>({
  documentId,
  limits,
  note,
  anyway,
  file,
}: Open & { file: F }): VersionUploadChange<F> {
  return {
    upload: {
      state: 'sending',
      documentId,
      limits,
      note,
      ...(anyway && { anyway }),
      file,
      sent: 0,
    },
    send: { documentId, file, note: sentNote(note) },
  };
}

/**
 * Version `document` once saved, with its message: "Version 3 uploaded", or "Saved as v3." with
 * what the file is the same as when the api's reply named a match (`duplicateOf`: the check
 * couldn't run). The upload panel uses it too for a version it finished after the pop-up closed.
 */
export function withSavedMessage({
  document,
  duplicateOf,
}: {
  document: Document;
  duplicateOf: readonly DuplicateMatch[];
}): SavedVersion {
  const sameFile = savedSameFile(duplicateOf, document.id);
  return sameFile
    ? { document, toast: `Saved as ${versionLabel(document.versionNumber)}.`, sameFile }
    : { document, toast: versionToast(document) };
}

/** The matches the api's reply names, unless the file was uploaded anyway. */
function replyMatches(upload: Open, outcome: UploadOutcome): readonly DuplicateMatch[] {
  if (upload.anyway || outcome.kind !== 'answered') return [];
  return DuplicatesAnswer.safeParse(outcome.body).data?.duplicateOf ?? [];
}

/** How sending ended: closed with the new version, or failed (offering Retry when it could help). */
function finished<F extends FileFacts>(
  upload: Extract<VersionUpload<F>, { state: 'sending' }>,
  outcome: UploadOutcome,
): VersionUploadChange<F> {
  const document = savedDocument(outcome);
  if (document) {
    return {
      upload: closedUpload,
      uploaded: withSavedMessage({ document, duplicateOf: replyMatches(upload, outcome) }),
    };
  }
  const { documentId, limits, note, anyway, file } = upload;
  const failed = {
    state: 'failed',
    documentId,
    limits,
    note,
    ...(anyway && { anyway }),
    file,
  } as const;
  if (outcome.kind === 'answered') {
    const { status, body } = outcome;
    const reason = uploadFailure(file, outcome, limits);
    return {
      upload: { ...failed, ...reason },
      ...(isSessionEnded(status, body) && { signIn: true }),
      ...((isNotAllowed(status, body) || isLevelTooLow(status, body)) && { refresh: true }),
    };
  }
  return { upload: { ...failed, ...uploadFailure(file, outcome, limits) } };
}

/**
 * The pop-up once the check of its file ended with `duplicateOf` (nothing when it couldn't run): the
 * warning when it is a Duplicate, else the file is sent if Upload was pressed while the check ran.
 */
function checked<F extends FileFacts>(
  upload: Picked<F>,
  duplicateOf: readonly DuplicateMatch[] | undefined,
): VersionUploadChange<F> {
  const { waiting } = upload;
  const rest = { ...upload };
  delete rest.checking;
  delete rest.waiting;
  const warning = duplicateOf && versionWarning(duplicateOf, upload.documentId);
  if (warning) return { upload: { ...rest, warning } };
  return waiting && canSend(rest) ? sending(rest) : { upload: rest };
}

/**
 * The pop-up after `event`. The note may be typed before or after the file is picked; a file whose
 * type or size is refused keeps Upload off. Any other file is checked for being a Duplicate as soon
 * as it is picked, and Upload pressed meanwhile waits for the check; a Duplicate shows its warning,
 * with Upload anyway (not for the current version), Restore vN (for an older version's file: the
 * pop-up closes and that version is restored instead) and Cancel, which takes the file away. Cancel
 * stops sending and keeps the file and note. Retry, offered only when it could help, resends the
 * same file and note. Closing while sending does not stop it: the upload goes on in the upload
 * panel, and Cancel is the way to stop it.
 */
export function nextVersionUpload<F extends FileFacts>(
  upload: VersionUpload<F>,
  event: VersionUploadEvent<F>,
): VersionUploadChange<F> {
  const unchanged = { upload };
  if (event.type === 'opened') {
    const { documentId, limits } = event;
    return { upload: { state: 'choosing', documentId, limits, note: '' } };
  }
  if (upload.state === 'closed') return unchanged;
  const { documentId, limits, note } = upload;
  switch (event.type) {
    case 'picked': {
      if (upload.state === 'sending') return unchanged;
      const problem = refusalMessage(event.file, limits);
      const choosing = { state: 'choosing', documentId, limits, note, file: event.file } as const;
      if (problem !== undefined) return { upload: { ...choosing, problem } };
      return { upload: { ...choosing, checking: true }, check: event.file };
    }
    case 'checked':
      if (upload.state !== 'choosing' || !upload.checking || upload.file !== event.file) {
        return unchanged;
      }
      return checked({ ...upload, file: event.file }, event.duplicateOf);
    case 'noted':
      if (upload.state === 'sending') return unchanged;
      if (upload.state === 'choosing') return { upload: { ...upload, note: oneLine(event.note) } };
      return {
        upload: {
          state: 'choosing',
          documentId,
          limits,
          note: oneLine(event.note),
          ...(upload.anyway && { anyway: upload.anyway }),
          file: upload.file,
        },
      };
    case 'uploaded':
      if (!canUpload(upload)) return unchanged;
      return upload.checking ? { upload: { ...upload, waiting: true } } : sending(upload);
    case 'uploadedAnyway':
      if (!canSend(upload) || !offers(upload.warning, 'uploadAnyway')) return unchanged;
      return sending({ ...upload, anyway: true });
    case 'restoreChosen': {
      const number = upload.state === 'choosing' ? upload.warning?.olderVersion : undefined;
      if (number === undefined) return unchanged;
      return { upload: closedUpload, restore: { documentId, number } };
    }
    case 'warningCancelled':
      if (upload.state !== 'choosing' || !upload.warning) return unchanged;
      return { upload: { state: 'choosing', documentId, limits, note } };
    case 'progress':
      return upload.state === 'sending' ? { upload: { ...upload, sent: event.sent } } : unchanged;
    case 'finished':
      return upload.state === 'sending' ? finished(upload, event.outcome) : unchanged;
    case 'cancelled':
      if (upload.state !== 'sending') return unchanged;
      return {
        upload: {
          state: 'choosing',
          documentId,
          limits,
          note,
          ...(upload.anyway && { anyway: upload.anyway }),
          file: upload.file,
        },
        stop: true,
      };
    case 'retried':
      return upload.state === 'failed' && upload.canRetry ? sending(upload) : unchanged;
    case 'closed': {
      if (upload.state !== 'sending') return { upload: closedUpload };
      const { file, sent, anyway } = upload;
      return {
        upload: closedUpload,
        handOver: {
          documentId,
          file,
          note: sentNote(note),
          sent,
          limits,
          ...(anyway && { anyway }),
        },
      };
    }
  }
}
