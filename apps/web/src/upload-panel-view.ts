import { formatSize } from './document-format';
import { panelAddress } from './document-link';
import { waitWords } from './form-problem';
import { type DuplicateMatch, type FileFacts } from './upload-answer';
import {
  countIn,
  isRetryable,
  isRunning,
  type LineEvent,
  type LineFile,
  type UploadLine,
} from './upload-line';

// What the upload panel shows of the upload line: its header, its list and its buttons, and when
// it closes by itself. Plain TypeScript, so the panel holds no rules of its own.

/** The panel's header: its two lines, and whether files run, some failed, or all went well. */
interface PanelSummary {
  title: string;
  detail: string;
  state: 'running' | 'failed' | 'done';
}

/** "1 file", "6 files". */
const filesCount = (count: number) => `${String(count)} ${count === 1 ? 'file' : 'files'}`;

/** "already exists" for one file, "already exist" for more. */
const alreadyExist = (count: number) => (count === 1 ? 'already exists' : 'already exist');

/** " · 6 already exist", when Duplicates wait for an answer. */
const waitingPart = (waiting: number) =>
  waiting > 0 ? ` · ${String(waiting)} ${alreadyExist(waiting)}` : '';

/** " · 1 failed", when files failed. */
const failedPart = (failed: number) => (failed > 0 ? ` · ${String(failed)} failed` : '');

/** How many of the files `line` saved were Duplicates uploaded anyway. */
function doneAnyway(line: UploadLine): number {
  const anyway = new Set(line.uploadedAnyway);
  return line.files.filter((file) => file.state === 'done' && anyway.has(file.id)).length;
}

/**
 * The header of an ended batch: "35 uploaded · 5 skipped · 1 failed" over how it went: what
 * still needs a look, else what became of the Duplicates ("5 already existed · 1 uploaded
 * anyway", the new copies moved to the trash counting as already existed), else "All done".
 */
function endedSummary(line: UploadLine): PanelSummary {
  const done = String(countIn(line, 'done'));
  const failed = countIn(line, 'failed');
  const waiting = countIn(line, 'duplicate');
  if (waiting > 0) {
    const them = waiting === 1 ? 'it' : 'them';
    return {
      title: `${done} uploaded${waitingPart(waiting)}${failedPart(failed)}`,
      detail: failed > 0 ? 'Some files need a look' : `Skip ${them} or upload ${them} anyway`,
      state: 'failed',
    };
  }
  const skipped = countIn(line, 'skipped');
  const skippedPart = skipped > 0 ? ` · ${String(skipped)} skipped` : '';
  const title = `${done} uploaded${skippedPart}${failedPart(failed)}`;
  if (failed > 0) return { title, detail: 'Some files need a look', state: 'failed' };
  const anyway = doneAnyway(line);
  const existed = skipped + countIn(line, 'trashed');
  const duplicates = [
    existed > 0 ? `${String(existed)} already existed` : '',
    anyway > 0 ? `${String(anyway)} uploaded anyway` : '',
  ].filter(Boolean);
  return { title, detail: duplicates.join(' · ') || 'All done', state: 'done' };
}

/** "1 checking · 2 sending · 19 waiting" ("1 checking" only while files are being checked). */
function runningDetail(line: UploadLine): string {
  const checking = countIn(line, 'checking');
  return [
    ...(checking > 0 ? [`${String(checking)} checking`] : []),
    `${String(countIn(line, 'sending'))} sending`,
    `${String(countIn(line, 'waiting'))} waiting`,
  ].join(' · ');
}

/**
 * The panel's header: "12 of 40 uploaded · 6 already exist · 1 failed" over "3 sending · 19
 * waiting" while files run (skipped files and new copies moved to the trash left out of the
 * count), and once the batch has ended
 * how it went (see `endedSummary`). A note (a skipped folder, a refused drop of over 100 files)
 * shows on its own and doesn't count as a failure.
 */
export function panelSummary(line: UploadLine): PanelSummary {
  if (line.files.length === 0)
    return { title: 'Nothing was uploaded', detail: '', state: 'failed' };
  if (!isRunning(line)) return endedSummary(line);
  const done = String(countIn(line, 'done'));
  const counted = String(line.files.length - countIn(line, 'skipped') - countIn(line, 'trashed'));
  const waiting = waitingPart(countIn(line, 'duplicate'));
  return {
    title: `${done} of ${counted} uploaded${waiting}${failedPart(countIn(line, 'failed'))}`,
    detail: runningDetail(line),
    state: 'running',
  };
}

/**
 * The line under the header while the api refuses uploads for coming too fast: "Paused: too many
 * uploads at once. Continuing in 3 seconds", counting down; nothing otherwise, or once nothing
 * runs any more.
 */
export function pausedText(line: UploadLine): string | undefined {
  if (line.pausedFor === undefined || !isRunning(line)) return;
  return `Paused: too many uploads at once. Continuing in ${waitWords(line.pausedFor)}`;
}

/**
 * The Duplicates' header, shown on the folded phone sheet while any wait for an answer: "3 files
 * already exist", with Skip all from 2 of them.
 */
export function duplicatesHeader(line: UploadLine): { text: string; skipAll: boolean } | undefined {
  const waiting = countIn(line, 'duplicate');
  if (waiting === 0) return;
  return { text: `${filesCount(waiting)} ${alreadyExist(waiting)}`, skipAll: waiting >= 2 };
}

const panelOrder = {
  duplicate: 0,
  failed: 1,
  checking: 2,
  sending: 2,
  waiting: 3,
  done: 4,
  skipped: 4,
  trashed: 4,
} as const;

/**
 * The panel's list: Duplicates waiting for an answer first, then failed files, then those checked
 * or sending, waiting, and finished (done, skipped, or its new copy moved to the trash), each in
 * pick order.
 */
export function inPanelOrder<F extends FileFacts>(line: UploadLine<F>): LineFile<F>[] {
  return line.files.toSorted((a, b) => panelOrder[a.state] - panelOrder[b.state]);
}

/** Files that, as things stand, won't be sent: they count for nothing in the overall bar. */
const notSent = new Set<LineFile['state']>(['failed', 'duplicate', 'skipped']);

/**
 * How much of the batch is sent, by size, from 0 to 1 (failed, Duplicate and skipped files left
 * out); nothing once it has ended.
 */
export function overallProgress(line: UploadLine): number | undefined {
  if (!isRunning(line)) return;
  let total = 0;
  let sent = 0;
  for (const file of line.files) {
    if (notSent.has(file.state)) continue;
    total += file.file.size;
    if (file.state === 'done' || file.state === 'trashed') sent += file.file.size;
    if (file.state === 'sending') sent += file.sent * file.file.size;
  }
  return total > 0 ? sent / total : 0;
}

/** A piece of a sentence the panel shows: plain words, or words that link to `href`. */
export type SentencePart = string | { text: string; href: string };

/** A version as the "Upload new version" pop-up names it: "v2". */
export const versionLabel = (versionNumber: number) => `v${String(versionNumber)}`;

/** `parts` with each run of plain words joined into one. */
export function joined(parts: readonly SentencePart[]): SentencePart[] {
  return parts.reduce<SentencePart[]>((sentence, part) => {
    const last = sentence.at(-1);
    if (typeof part === 'string' && typeof last === 'string') {
      return [...sentence.slice(0, -1), last + part];
    }
    return [...sentence, part];
  }, []);
}

/**
 * The words naming the first of `matches`, inside a sentence: "version 2 of " when it isn't the
 * current version, its title linking to the kept document, ", in the <trash>" when it is there,
 * then " and 2 more" for the other matches. Nothing when there is no match.
 */
export function firstMatchParts(matches: readonly DuplicateMatch[]): SentencePart[] {
  const [first, ...rest] = matches;
  if (!first) return [];
  return [
    ...(first.isCurrentVersion ? [] : [`version ${String(first.versionNumber)} of `]),
    { text: first.title, href: panelAddress('/', first.documentId) },
    ...(first.inTrash ? [', in the ', { text: 'trash', href: '/trash' }] : []),
    ...(rest.length > 0 ? [` and ${String(rest.length)} more`] : []),
  ];
}

/**
 * A Duplicate's warning under its name: "This file already exists. Already kept as <title>." (or
 * "Same as version 2 of <title>." when the match isn't the current version), "…, in the <trash>:
 * restore it from the trash instead." when the match is in the trash, and "… and 2 more." for
 * several matches, of which the first is named. The title links to the kept document. Once the
 * file is `saved` all the same (the api's answer named the matches), it opens "This file already
 * existed."
 */
export function duplicateWarning(
  matches: readonly DuplicateMatch[],
  saved = false,
): SentencePart[] {
  const [first] = matches;
  if (!first) return [];
  const lead = saved ? 'This file already existed.' : 'This file already exists.';
  return joined([
    first.isCurrentVersion ? `${lead} Already kept as ` : `${lead} Same as `,
    ...firstMatchParts(matches),
    first.inTrash ? ': restore it from the trash instead.' : '.',
  ]);
}

/**
 * The warning of a Duplicate, waiting or skipped: "Same file as invoice.pdf in this upload." when
 * it matches an earlier file of the batch, else what `duplicateWarning` says of its matches.
 */
export function duplicateWarningOf(
  file: Extract<LineFile, { state: 'duplicate' | 'skipped' }>,
): SentencePart[] {
  if (file.sameAs !== undefined) return [`Same file as ${file.sameAs} in this upload.`];
  return duplicateWarning(file.matches);
}

/** A sentence's words alone, without its links. */
const wordsOf = (parts: readonly SentencePart[]) =>
  parts.map((part) => (typeof part === 'string' ? part : part.text)).join('');

/**
 * The line under a file's name in the panel: "Checking", "64%", "Waiting · 1.6 MB", "Uploaded",
 * "Skipped", "New copy moved to the trash", a Duplicate's warning (or, once saved, that
 * it already existed), or why it failed.
 */
export function statusText(file: LineFile): string {
  switch (file.state) {
    case 'waiting':
      return `Waiting · ${formatSize(file.file.size)}`;
    case 'checking':
      return 'Checking';
    case 'duplicate':
      return wordsOf(duplicateWarningOf(file));
    case 'skipped':
      return 'Skipped';
    case 'trashed':
      return 'New copy moved to the trash';
    case 'sending':
      return `${String(Math.floor(Math.min(Math.max(file.sent, 0), 1) * 100))}%`;
    case 'done':
      return file.alreadyExisted
        ? wordsOf(duplicateWarning(file.alreadyExisted, true))
        : 'Uploaded';
    case 'failed':
      return file.message;
  }
}

/**
 * Whether the panel closes by itself: only once the batch has ended and every file worked (a note
 * doesn't stop it), none of them already existing as the api's answer said, and only on Documents. On the other pages (`away`) it stays until the person
 * comes back to Documents or closes it, so a batch that ended elsewhere is still seen.
 */
export function closesByItself(line: UploadLine, away: boolean): boolean {
  return (
    !away &&
    line.files.length > 0 &&
    line.files.every((file) => file.state === 'done' && !file.alreadyExisted)
  );
}

/**
 * Whether the panel's list shows: as the person last folded or unfolded it (`chosen`), else open
 * on a wide screen and folded to the summary line on a phone, where it is a bottom sheet.
 */
export function isPanelOpen(chosen: boolean | undefined, phone: boolean): boolean {
  return chosen ?? !phone;
}

/** Which of the footer's buttons the panel offers. */
interface PanelActions {
  /** "Retry all failed": only for 2 or more failed files that trying again could help. */
  retryAllFailed: boolean;
  /** "Clear finished": only when some files are done, skipped or moved to the trash. */
  clearFinished: boolean;
  /** "Cancel all": only while files are sending or waiting. */
  cancelAll: boolean;
  /**
   * "Skip all N duplicates" (this label) and "Upload all anyway": only with 2 or more Duplicates
   * waiting for an answer.
   */
  answerAllDuplicates?: string;
  /** "Review": walks the Duplicates one at a time, while any waits for an answer. */
  review: boolean;
}

/** Which of the footer's buttons the panel offers for `line`. */
export function panelActions(line: UploadLine): PanelActions {
  const waiting = countIn(line, 'duplicate');
  return {
    retryAllFailed: line.files.filter(isRetryable).length >= 2,
    clearFinished: (['done', 'skipped', 'trashed'] as const).some(
      (state) => countIn(line, state) > 0,
    ),
    cancelAll: isRunning(line),
    review: waiting > 0,
    ...(waiting >= 2 && { answerAllDuplicates: `Skip all ${String(waiting)} duplicates` }),
  };
}

/** A Duplicate waiting for an answer. */
type Waiting<F extends FileFacts> = Extract<LineFile<F>, { state: 'duplicate' }>;

const isWaiting = <F extends FileFacts>(file: LineFile<F>): file is Waiting<F> =>
  file.state === 'duplicate';

/** How the Review panel answers: the shown Duplicate, or every waiting one the same way. */
export type ReviewAnswer = Extract<
  LineEvent,
  { type: 'skipped' | 'uploadedAnyway' | 'skippedAllDuplicates' | 'uploadedAllAnyway' }
>;

/** One step of the Review panel's walk over the waiting Duplicates. */
interface ReviewStep<F extends FileFacts> {
  /** The Duplicate shown now. */
  file: Waiting<F>;
  /** Where the walk is: "2 of 3". */
  position: string;
  /** The tick box that answers the rest the same way, "Do the same for the other 2"; none for the last. */
  sameForOthers?: string;
  /** The ids the walk goes over, in order, for the next step: keep them while the panel is open. */
  walked: readonly string[];
  /**
   * The line event for answering the shown Duplicate with Skip or Upload anyway, or, with
   * `forOthers` ticked, every waiting Duplicate the same way.
   */
  answer: (choice: 'skip' | 'uploadAnyway', forOthers: boolean) => ReviewAnswer;
}

/**
 * The Review panel's step over `line`: the Duplicates walked so far (`walked`, empty when the
 * walk begins) with any found since added at its end, and the first of them still waiting for an
 * answer, wherever it was answered (in the panel or on its row). Nothing once none waits.
 */
export function reviewStep<F extends FileFacts>(
  line: UploadLine<F>,
  walked: readonly string[],
): ReviewStep<F> | undefined {
  const waiting = line.files.filter(isWaiting);
  const added = waiting.filter(({ id }) => !walked.includes(id)).map(({ id }) => id);
  const ids = added.length > 0 ? [...walked, ...added] : walked;
  const at = ids.findIndex((id) => waiting.some((file) => file.id === id));
  const file = waiting.find(({ id }) => id === ids[at]);
  if (!file) return;
  const others = waiting.length - 1;
  return {
    file,
    position: `${String(at + 1)} of ${String(ids.length)}`,
    ...(others > 0 && { sameForOthers: `Do the same for the other ${String(others)}` }),
    walked: ids,
    answer: (choice, forOthers) => {
      const all = forOthers && others > 0;
      if (choice === 'skip')
        return all ? { type: 'skippedAllDuplicates' } : { type: 'skipped', id: file.id };
      return all ? { type: 'uploadedAllAnyway' } : { type: 'uploadedAnyway', id: file.id };
    },
  };
}

/** What the Review panel says of the kept document a Duplicate matches. */
interface KeptFacts {
  /** "Version 2, not the current one". */
  version: string;
  /** The folder it sits in ("Documents" at the top), when known. */
  folder?: string;
  /** When it is in the trash: the tag, and the link to restore it from there instead. */
  trash?: { tag: string; restore: { text: string; href: string } };
}

/**
 * What the Review panel says of the document `match` names: the version, the `folder` it sits in
 * (`null` for the top, nothing when not known) and, when trashed, that it is in the trash.
 */
export function keptFacts(
  match: DuplicateMatch,
  folder: { name: string } | null | undefined,
): KeptFacts {
  const which = match.isCurrentVersion ? 'the current one' : 'not the current one';
  return {
    version: `Version ${String(match.versionNumber)}, ${which}`,
    ...(folder !== undefined && { folder: folder?.name ?? 'Documents' }),
    ...(match.inTrash && {
      trash: {
        tag: 'In the trash',
        restore: { text: 'Restore it from the trash instead', href: '/trash' },
      },
    }),
  };
}
