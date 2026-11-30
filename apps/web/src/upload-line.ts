import { formatSize } from './document-format';
import type { Document } from './document-list';
import { isLevelTooLow, isNotAllowed } from './lib/api/not-allowed';
import { isSessionEnded } from './lib/api/session-ended';
import {
  type DuplicateMatch,
  type FileFacts,
  folderGoneMessage,
  isFolderGone,
  pauseFor,
  refusalMessage,
  roleLost,
  savedDocument,
  uploadFailure,
  type UploadOutcome,
} from './upload-answer';
import {
  alreadyExisted,
  asDuplicate,
  newCopyNotTrashed,
  newCopyTrashed,
  replyMatches,
  skipped,
  twinOf,
  uploadedAnyway,
} from './upload-line-duplicates';
import type { UploadLimits } from './upload-limits';

// The upload line: every file picked for upload, in pick order, and all the rules of sending
// them (3 at a time, early refusals, the Duplicate check, failures one by one, pausing on "Too
// many uploads"). Plain TypeScript, with no browser, React or timers: the upload hook
// fingerprints, checks and sends what the line asks for, tells it how each one went, and tells it
// each second of a pause that goes by. What the panel shows of it lives in
// `upload-panel-view.ts`, what leaving the page asks in `upload-leaving.ts`, how the api's answers
// read in `upload-answer.ts`, and the Duplicate rules in `upload-line-duplicates.ts`.

/** How many files are sent at the same time; the rest wait their turn. */
const sendingAtOnce = 3;
/** The most files one drop or pick may hold; a bigger one adds nothing. */
const filesPerPick = 100;

/** The drop slot's limits, from the install's: "up to 100 at once, 100 MB each". */
export function dropSlotLimits({ maxSizeBytes }: UploadLimits): string {
  return `up to ${String(filesPerPick)} at once, ${formatSize(maxSizeBytes)} each`;
}

/** Why a drop's folders were left out, when it held any. */
function folderNote(folders: number, files: number): string | undefined {
  if (folders === 0) return;
  if (files === 0)
    return "Folders can't be uploaded. Open the folder and drop the files inside it instead.";
  const skipped = folders === 1 ? 'The folder was' : `${String(folders)} folders were`;
  return `${skipped} skipped: folders can't be uploaded. The other files are uploading.`;
}

/**
 * What a Duplicate matches: the documents already kept, or (`sameAs`, with no documents) the name
 * of another file of the line not yet finished with the same fingerprint.
 */
interface DuplicateOf {
  matches: readonly DuplicateMatch[];
  sameAs?: string;
}

/**
 * One file in the upload line, with its local id (two files may share a name): waiting its turn
 * (`checked` once the Duplicate check is behind it: uploaded anyway, or retried), being checked
 * (its fingerprint worked out, then asked about), a Duplicate waiting for an answer (with what it
 * matches), skipped, sending (with how much is sent, from 0 to 1), done (with the saved document,
 * the documents that `alreadyExisted` with its bytes as the api's answer named them, and why
 * moving the new copy to the trash failed), its new copy moved to the trash (saved although its
 * bytes already existed: that `document`, and what it matched), or failed (with the message and
 * whether trying again could help).
 */
export type LineFile<F extends FileFacts = FileFacts> = { id: string; file: F } & (
  | { state: 'waiting'; checked?: true }
  | { state: 'checking' }
  | ({ state: 'duplicate' } & DuplicateOf)
  | ({ state: 'skipped' } & DuplicateOf)
  | { state: 'sending'; sent: number }
  | {
      state: 'done';
      document: Document;
      alreadyExisted?: readonly DuplicateMatch[];
      note?: string;
    }
  | { state: 'trashed'; document: Document; matches: readonly DuplicateMatch[] }
  | { state: 'failed'; message: string; canRetry: boolean }
);

/** Every file picked since the panel was last closed, in pick order. */
export interface UploadLine<F extends FileFacts = FileFacts> {
  files: readonly LineFile<F>[];
  /** How many files were ever added, so each one gets an id of its own. */
  added: number;
  /**
   * The install's upload limits as of the last drop or pick, which word the server's refusals too,
   * so files finishing on another page need no limits of their own.
   */
  limits?: UploadLimits;
  /** Each file's fingerprint once worked out, by id, to find two identical files in the line. */
  fingerprints?: Readonly<Record<string, string>>;
  /** Why the last drop or pick added nothing ("That's 140 files. ..."), or left its folders out. */
  note?: string;
  /** Set once the role no longer allows uploading: nothing more is sent, and waiting files fail. */
  roleLost?: true;
  /** Set once the session has ended: the page goes to sign-in, and nothing more is sent. */
  sessionEnded?: true;
  /**
   * While the api refuses uploads for coming too fast (`429 rate_limited`): the seconds left until
   * the line carries on by itself. Nothing new is checked or sent meanwhile.
   */
  pausedFor?: number;
  /**
   * The ids of the Duplicates the person chose to upload anyway (or after all, once skipped), so
   * the ended batch can say how many; nothing about them is sent or kept.
   */
  uploadedAnyway?: readonly string[];
}

/**
 * What happens to the line: files are dropped or picked (a drop may also hold folders, which are
 * never uploaded), a file's fingerprint is worked out (nothing when it couldn't be) and the api
 * answers whether it is a Duplicate (nothing when the check failed), a Duplicate is skipped or
 * uploaded anyway (or all of them), a skipped one is uploaded after all, a file's sending moves on or ends (saved, or with the outcome that says why
 * not), a second of a pause goes by, a saved file's new copy is moved to the trash (or that failed, with why), a failed file is retried (or all of them), a file's × is pressed (cancelled), Cancel all
 * or Clear finished is pressed, the panel is closed, or a new version still sending is handed
 * over by its pop-up (see `HandedOver`).
 */
export type LineEvent<F extends FileFacts = FileFacts> =
  | { type: 'picked'; files: readonly F[]; folders?: number; limits: UploadLimits }
  | { type: 'fingerprinted'; id: string; sha256: string | undefined }
  | { type: 'checked'; id: string; duplicateOf: readonly DuplicateMatch[] | undefined }
  | { type: 'skipped'; id: string }
  | { type: 'uploadedAnyway'; id: string }
  | { type: 'skippedAllDuplicates' }
  | { type: 'uploadedAllAnyway' }
  | { type: 'uploadedAfterAll'; id: string }
  | { type: 'trashedNewCopy'; id: string }
  | { type: 'newCopyNotTrashed'; id: string; note: string }
  | { type: 'progress'; id: string; sent: number }
  | { type: 'finished'; id: string; outcome: UploadOutcome }
  | { type: 'pauseTicked' }
  | { type: 'retried'; id: string }
  | { type: 'retriedAllFailed' }
  | { type: 'cancelled'; id: string }
  | { type: 'cancelledAll' }
  | { type: 'clearedFinished' }
  | { type: 'closed' }
  | ({ type: 'handedOver' } & HandedOver<F>);

/**
 * A new version still sending that its pop-up hands over to the line as it closes: the file, how
 * much is sent, the limits that word its refusals, and whether it goes anyway (its reply's matches
 * are then not shown).
 */
export interface HandedOver<F extends FileFacts = FileFacts> {
  file: F;
  sent: number;
  limits: UploadLimits;
  anyway?: true;
}

/**
 * The line after an event, the files to start sending now, the files whose fingerprint to work
 * out now, the fingerprints to ask the api about now, the ids of the files whose checking or
 * sending must stop now (cancelled), the document just saved (or the one a new version was just
 * saved to), and what the page must do now: go
 * to sign-in at once (the session ended), or soft-refresh (the role no longer allows uploading;
 * once per batch).
 */
export interface LineChange<F extends FileFacts = FileFacts> {
  line: UploadLine<F>;
  start: readonly LineFile<F>[];
  fingerprint?: readonly LineFile<F>[];
  check?: readonly { id: string; sha256: string }[];
  stop?: readonly string[];
  saved?: Document;
  /** A new version saved, with the matches the api's reply names (none once uploaded anyway). */
  savedVersion?: { document: Document; duplicateOf: readonly DuplicateMatch[] };
  /** The new copies to move to the trash now, each with the id of its file. */
  trash?: readonly { id: string; document: Document }[];
  signIn?: true;
  refresh?: true;
}

/** The line before anything is picked. */
export const emptyLine: UploadLine<never> = { files: [], added: 0 };

/** Whether `file` holds one of the 3 places: being checked or sending. */
const holdsPlace = ({ state }: LineFile) => state === 'checking' || state === 'sending';

/**
 * Gives waiting files their turn, in line order, while fewer than 3 hold a place: a file whose
 * check is behind it starts sending, any other one is checked first (its fingerprint worked out).
 * Once the session has ended, or while the line is paused, nothing starts; once the role no
 * longer allows uploading, waiting files fail instead.
 */
function startWaiting<F extends FileFacts>(line: UploadLine<F>): LineChange<F> {
  if (line.sessionEnded || line.pausedFor !== undefined) return { line, start: [] };
  if (line.roleLost) {
    const files = line.files.map((file): LineFile<F> =>
      file.state === 'waiting'
        ? { id: file.id, file: file.file, state: 'failed', message: roleLost, canRetry: false }
        : file,
    );
    return { line: { ...line, files }, start: [] };
  }
  let free = sendingAtOnce - line.files.filter(holdsPlace).length;
  const start: LineFile<F>[] = [];
  const fingerprint: LineFile<F>[] = [];
  const files = line.files.map((file): LineFile<F> => {
    if (file.state !== 'waiting' || free <= 0) return file;
    free -= 1;
    const { id } = file;
    const next: LineFile<F> = file.checked
      ? { id, file: file.file, state: 'sending', sent: 0 }
      : { id, file: file.file, state: 'checking' };
    (file.checked ? start : fingerprint).push(next);
    return next;
  });
  return { line: { ...line, files }, start, ...(fingerprint.length > 0 && { fingerprint }) };
}

/**
 * Adds a drop or pick to the end of the line: refused files fail at once, the rest wait their
 * turn, and folders are left out with a note.
 */
function picked<F extends FileFacts>(
  line: UploadLine<F>,
  { files, folders = 0, limits }: Extract<LineEvent<F>, { type: 'picked' }>,
): UploadLine<F> {
  if (files.length > filesPerPick) {
    const note = `That's ${String(files.length)} files. You can drop up to ${String(filesPerPick)} at once; nothing was uploaded.`;
    return { ...line, note, limits };
  }
  const added = files.map((file, at): LineFile<F> => {
    const id = String(line.added + at + 1);
    const message = refusalMessage(file, limits);
    return message === undefined
      ? { id, file, state: 'waiting' }
      : { id, file, state: 'failed', message, canRetry: false };
  });
  const note = folderNote(folders, files.length);
  return {
    ...line,
    files: [...line.files, ...added],
    added: line.added + added.length,
    note,
    limits,
  };
}

/** The line with file `id` changed by `change` when it is in `state`; unchanged otherwise. */
function withFileIn<F extends FileFacts, S extends LineFile['state']>(
  line: UploadLine<F>,
  id: string,
  state: S,
  change: (file: Extract<LineFile<F>, { state: S }>) => LineFile<F>,
): UploadLine<F> {
  const isIn = (file: LineFile<F>): file is Extract<LineFile<F>, { state: S }> =>
    file.id === id && file.state === state;
  const at = line.files.findIndex(isIn);
  const file = line.files[at];
  if (file === undefined || !isIn(file)) return line;
  return { ...line, files: line.files.with(at, change(file)) };
}

/**
 * The line once the check of file `id` is behind it with no Duplicate found (or it couldn't run):
 * the file starts sending in the place it holds.
 */
function checkedThrough<F extends FileFacts>(line: UploadLine<F>, id: string): LineChange<F> {
  const next = withFileIn(line, id, 'checking', ({ file }) => ({
    id,
    file,
    state: 'waiting',
    checked: true,
  }));
  return next === line ? { line, start: [] } : startWaiting(next);
}

/**
 * The line once file `id`'s fingerprint is worked out. When another file of the line not yet
 * finished (see `twinOf`) has the same one, the file is a Duplicate of it and steps out of the
 * line; else the api is asked about it. When the fingerprint couldn't be worked out, the check
 * can't run and the file is sent.
 */
function fingerprinted<F extends FileFacts>(
  line: UploadLine<F>,
  { id, sha256 }: Extract<LineEvent<F>, { type: 'fingerprinted' }>,
): LineChange<F> {
  if (sha256 === undefined) return checkedThrough(line, id);
  if (!line.files.some((file) => file.id === id && file.state === 'checking')) {
    return { line, start: [] };
  }
  const next = { ...line, fingerprints: { ...line.fingerprints, [id]: sha256 } };
  const twin = twinOf(next, id, sha256);
  if (!twin) return { line: next, start: [], check: [{ id, sha256 }] };
  return startWaiting(
    withFileIn(next, id, 'checking', (file) => asDuplicate(file, [], twin.file.name)),
  );
}

/**
 * The line once the api has answered the check of file `id`: a Duplicate steps out of the line
 * to wait for an answer, freeing its place for the next waiting file; any other file is sent.
 */
function checked<F extends FileFacts>(
  line: UploadLine<F>,
  { id, duplicateOf = [] }: Extract<LineEvent<F>, { type: 'checked' }>,
): LineChange<F> {
  if (duplicateOf.length === 0) return checkedThrough(line, id);
  const next = withFileIn(line, id, 'checking', (file) => asDuplicate(file, duplicateOf));
  return next === line ? { line, start: [] } : startWaiting(next);
}

/** The line with every waiting Duplicate skipped. */
function skippedAll<F extends FileFacts>(line: UploadLine<F>): UploadLine<F> {
  const files = line.files.map((file) => (file.state === 'duplicate' ? skipped(file) : file));
  return { ...line, files };
}

/**
 * The line once "Move the new copy to the trash" is pressed on file `id`, saved although its
 * bytes already existed: its new copy reads as moved to the trash, and is to be moved there now.
 */
function trashedNewCopy<F extends FileFacts>(line: UploadLine<F>, id: string): LineChange<F> {
  const next = withFileIn(line, id, 'done', (file) => newCopyTrashed(file) ?? file);
  const file = next.files.find((each) => each.id === id);
  if (next === line || file?.state !== 'trashed') return { line, start: [] };
  return { line: next, start: [], trash: [{ id, document: file.document }] };
}

/**
 * The line once the api refused sending file `id` for too many uploads at once: the file goes
 * back in line where it was (waiting, its check behind it), and the whole line pauses for
 * `seconds`, or for longer when it already waits longer.
 */
function pausedBy<F extends FileFacts>(
  line: UploadLine<F>,
  id: string,
  seconds: number,
): LineChange<F> {
  const next = withFileIn(line, id, 'sending', ({ file }) => ({
    id,
    file,
    state: 'waiting',
    checked: true,
  }));
  if (next === line) return { line, start: [] };
  return { line: { ...next, pausedFor: Math.max(seconds, line.pausedFor ?? 0) }, start: [] };
}

/** The states of a file still to be sent: waiting, being checked, or a Duplicate waiting for an answer. */
const stillToSend = new Set<LineFile['state']>(['waiting', 'checking', 'duplicate']);

/**
 * The line once the folder `folder` isn't available any more (deleted, or now hidden from the
 * person): every file still to be sent there fails as the refused one did, never going anywhere
 * else, and the ones being checked stop. Files already sending there get their own answer.
 */
function folderGone<F extends FileFacts>(
  line: UploadLine<F>,
  folder: { id: string; name: string },
): { line: UploadLine<F>; stop: string[] } {
  const stop: string[] = [];
  const files = line.files.map((file): LineFile<F> => {
    if (file.file.folder?.id !== folder.id || !stillToSend.has(file.state)) return file;
    if (file.state === 'checking') stop.push(file.id);
    const message = folderGoneMessage(folder);
    return { id: file.id, file: file.file, state: 'failed', message, canRetry: false };
  });
  return { line: { ...line, files }, stop };
}

/** The line a second later in its pause; once the pause is over, it carries on by itself. */
function pauseTicked<F extends FileFacts>(line: UploadLine<F>): LineChange<F> {
  if (line.pausedFor === undefined) return { line, start: [] };
  if (line.pausedFor > 1) return { line: { ...line, pausedFor: line.pausedFor - 1 }, start: [] };
  return startWaiting({ ...line, pausedFor: undefined });
}

/** Whether `file` failed in a way that trying again could help. */
export const isRetryable = (file: LineFile) => file.state === 'failed' && file.canRetry;

/** The line with the files that `retry` picks sent to the back of the line, waiting again. */
function retried<F extends FileFacts>(
  line: UploadLine<F>,
  retry: (file: LineFile<F>) => boolean,
): UploadLine<F> {
  const again = line.files.filter((file) => isRetryable(file) && retry(file));
  if (again.length === 0) return line;
  const files = [
    ...line.files.filter((file) => !again.includes(file)),
    ...again.map(({ id, file }): LineFile<F> => ({ id, file, state: 'waiting', checked: true })),
  ];
  return { ...line, files };
}

/** The ids of the files still being checked or sending among `files`, whose work must stop. */
const sendingIds = (files: readonly LineFile[]) => files.filter(holdsPlace).map(({ id }) => id);

/**
 * The line without the files `drop` picks among those not done (cancelled while checked, sending
 * or waiting, removed once failed), the ones to stop, and the waiting files that now start.
 */
function cancelled<F extends FileFacts>(
  line: UploadLine<F>,
  drop: (file: LineFile<F>) => boolean,
): LineChange<F> {
  const gone = line.files.filter((file) => file.state !== 'done' && drop(file));
  if (gone.length === 0) return { line, start: [] };
  const files = line.files.filter((file) => !gone.includes(file));
  return { ...startWaiting({ ...line, files }), stop: sendingIds(gone) };
}

/** The states "Clear finished" clears: saved, skipped, or saved and its new copy moved to the trash. */
const finishedWell = new Set<LineFile['state']>(['done', 'skipped', 'trashed']);

/**
 * The upload line after `event`, the files to check or start sending now (at most 3 at once, the
 * rest wait in pick order), and the document `event` saved. Events for a file that isn't in the
 * matching state, such as a late answer, change nothing.
 */
export function nextLine<F extends FileFacts>(
  line: UploadLine<F>,
  event: LineEvent<F>,
): LineChange<F> {
  switch (event.type) {
    case 'picked':
      return startWaiting(picked(line, event));
    case 'fingerprinted':
      return fingerprinted(line, event);
    case 'checked':
      return checked(line, event);
    case 'skipped':
      return { line: withFileIn(line, event.id, 'duplicate', skipped), start: [] };
    case 'uploadedAnyway':
      return startWaiting(uploadedAnyway(line, ({ id }) => id === event.id));
    case 'skippedAllDuplicates':
      return { line: skippedAll(line), start: [] };
    case 'uploadedAllAnyway':
      return startWaiting(uploadedAnyway(line, () => true));
    case 'uploadedAfterAll':
      return startWaiting(uploadedAnyway(line, ({ id }) => id === event.id, 'skipped'));
    case 'trashedNewCopy':
      return trashedNewCopy(line, event.id);
    case 'newCopyNotTrashed':
      return {
        line: withFileIn(line, event.id, 'trashed', (file) => newCopyNotTrashed(file, event.note)),
        start: [],
      };
    case 'progress':
      return {
        line: withFileIn(line, event.id, 'sending', (file) => ({ ...file, sent: event.sent })),
        start: [],
      };
    case 'finished': {
      const pause = pauseFor(event.outcome);
      if (pause !== undefined) return pausedBy(line, event.id, pause);
      const document = savedDocument(event.outcome);
      const { status, body } = event.outcome.kind === 'answered' ? event.outcome : {};
      const next = withFileIn(line, event.id, 'sending', (sending) => {
        const { id, file } = sending;
        return document
          ? { id, file, state: 'done', document, ...alreadyExisted(line, sending, body) }
          : { id, file, state: 'failed', ...uploadFailure(file, event.outcome, line.limits) };
      });
      if (next === line) return { line, start: [] };
      if (isSessionEnded(status, body) && !line.sessionEnded) {
        return { line: { ...next, sessionEnded: true }, start: [], signIn: true };
      }
      if (isNotAllowed(status, body) && !line.roleLost) {
        return { ...startWaiting({ ...next, roleLost: true }), refresh: true };
      }
      // Only this folder's level was lowered: the file fails, the rest go on, the page refreshes.
      if (isLevelTooLow(status, body)) return { ...startWaiting(next), refresh: true };
      const folder = line.files.find(({ id }) => id === event.id)?.file.folder;
      if (folder && isFolderGone(event.outcome)) {
        // The folders on show are out of date: the page loads them again.
        const stopped = folderGone(next, folder);
        return { ...startWaiting(stopped.line), stop: stopped.stop, refresh: true };
      }
      const version = line.files.find(({ id }) => id === event.id)?.file.newVersionOf;
      if (version === undefined || !document) return { ...startWaiting(next), saved: document };
      return {
        ...startWaiting(next),
        savedVersion: { document, duplicateOf: replyMatches(line, event.id, body) },
      };
    }
    case 'pauseTicked':
      return pauseTicked(line);
    case 'retried':
      return startWaiting(retried(line, ({ id }) => id === event.id));
    case 'retriedAllFailed':
      return startWaiting(retried(line, () => true));
    case 'cancelled':
      return cancelled(line, ({ id }) => id === event.id);
    case 'cancelledAll':
      return cancelled(line, (file) => holdsPlace(file) || file.state === 'waiting');
    case 'clearedFinished':
      return {
        line: {
          ...line,
          files: line.files.filter(({ state }) => !finishedWell.has(state)),
        },
        start: [],
      };
    case 'closed':
      return {
        line: { files: [], added: line.added },
        start: [],
        stop: sendingIds(line.files),
      };
    case 'handedOver': {
      const { file, sent, limits, anyway }: HandedOver<F> = event;
      const id = String(line.added + 1);
      const files = [...line.files, { id, file, state: 'sending', sent } as const];
      const uploadedAnyway = anyway ? [...(line.uploadedAnyway ?? []), id] : line.uploadedAnyway;
      return {
        line: {
          ...line,
          files,
          added: line.added + 1,
          limits,
          ...(uploadedAnyway && { uploadedAnyway }),
        },
        start: [],
      };
    }
  }
}

/** How many files of `line` are in `state`. */
export const countIn = (line: UploadLine, state: LineFile['state']) =>
  line.files.filter((file) => file.state === state).length;

/** How many files are still being checked, sending or waiting. */
export const unfinished = (line: UploadLine) =>
  countIn(line, 'checking') + countIn(line, 'sending') + countIn(line, 'waiting');

/**
 * Whether files are still being checked, sending or waiting (never once the session has ended):
 * while they are, leaving the page warns first (the browser's "Leave site?").
 */
export function isRunning(line: UploadLine): boolean {
  return !line.sessionEnded && unfinished(line) > 0;
}
