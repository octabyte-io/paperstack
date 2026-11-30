import { type DuplicateMatch, DuplicatesAnswer, type FileFacts } from './upload-answer';
import type { LineFile, UploadLine } from './upload-line';

// The upload line's rules about Duplicates: which file a fingerprint matches in the line, what a
// file becomes once found to be one, skipped, uploaded anyway, or saved all the same and its new
// copy moved to the trash, and which matches an upload's reply names. Plain TypeScript; the line
// (`upload-line.ts`) stays the one place that applies them.

/** A file of the line in `state`. */
type In<F extends FileFacts, S extends LineFile['state']> = Extract<LineFile<F>, { state: S }>;

/** The states of a file not yet finished: waiting its turn, being checked, or sending. */
const notFinished = new Set<LineFile['state']>(['waiting', 'checking', 'sending']);

/**
 * The file a fingerprint `sha256` makes file `id` a Duplicate of: the first other file of the
 * line, from any drop or pick, with the same fingerprint that is not yet finished (waiting, being
 * checked or sending), so the api can't know of it yet. A finished one is left to the api's check,
 * which names a saved one with a link; a refused file is never fingerprinted, so never compared.
 */
export function twinOf<F extends FileFacts>(
  line: UploadLine<F>,
  id: string,
  sha256: string,
): LineFile<F> | undefined {
  return line.files.find(
    (file) =>
      file.id !== id && notFinished.has(file.state) && line.fingerprints?.[file.id] === sha256,
  );
}

/**
 * File `file`, being checked, as a Duplicate waiting for an answer: of the documents already kept
 * that `matches` names, or (`sameAs`) of the line's file of that name.
 */
export const asDuplicate = <F extends FileFacts>(
  { id, file }: In<F, 'checking'>,
  matches: readonly DuplicateMatch[],
  sameAs?: string,
): LineFile<F> => ({
  id,
  file,
  state: 'duplicate',
  matches,
  ...(sameAs !== undefined && { sameAs }),
});

/** A Duplicate skipped: struck through, and never sent. */
export const skipped = <F extends FileFacts>(file: In<F, 'duplicate'>): LineFile<F> => ({
  ...file,
  state: 'skipped',
});

/**
 * The line with the files `upload` picks among the Duplicates (or, `after` all, among the skipped
 * ones) uploaded anyway: sent to the back of the line, their check behind them, and remembered as
 * uploaded anyway. The same line when it picks none.
 */
export function uploadedAnyway<F extends FileFacts>(
  line: UploadLine<F>,
  upload: (file: LineFile<F>) => boolean,
  state: 'duplicate' | 'skipped' = 'duplicate',
): UploadLine<F> {
  const anyway = line.files.filter((file) => file.state === state && upload(file));
  if (anyway.length === 0) return line;
  const files = [
    ...line.files.filter((file) => !anyway.includes(file)),
    ...anyway.map(({ id, file }): LineFile<F> => ({ id, file, state: 'waiting', checked: true })),
  ];
  const ids = [...(line.uploadedAnyway ?? []), ...anyway.map(({ id }) => id)];
  return { ...line, files, uploadedAnyway: ids };
}

/** The matches an upload's reply `body` names for file `id`; none once it was uploaded anyway. */
export function replyMatches(line: UploadLine, id: string, body: unknown): DuplicateMatch[] {
  if (line.uploadedAnyway?.includes(id)) return [];
  return DuplicatesAnswer.safeParse(body).data?.duplicateOf ?? [];
}

/**
 * What saved file `id` says of the documents that `alreadyExisted` with its bytes, as the api's
 * reply `body` names them (the check before sending couldn't run, or someone uploaded the same
 * file meanwhile); nothing once uploaded anyway, or for a new version, whose bytes matching
 * another document's must never offer to trash that document.
 */
export function alreadyExisted<F extends FileFacts>(
  line: UploadLine<F>,
  { id, file }: In<F, 'sending'>,
  body: unknown,
): { alreadyExisted: DuplicateMatch[] } | undefined {
  if (file.newVersionOf !== undefined) return;
  const matches = replyMatches(line, id, body);
  return matches.length > 0 ? { alreadyExisted: matches } : undefined;
}

/**
 * A saved file whose bytes already existed, once "Move the new copy to the trash" is pressed: its
 * new copy moved to the trash (a finished state of its own, neither skipped nor uploaded). Nothing
 * for a plain saved file.
 */
export function newCopyTrashed<F extends FileFacts>(file: In<F, 'done'>): LineFile<F> | undefined {
  const { id, document, alreadyExisted: matches } = file;
  if (!matches) return;
  return { id, file: file.file, state: 'trashed', matches, document };
}

/** A new copy that couldn't be moved to the trash after all: saved again, with why (`note`). */
export const newCopyNotTrashed = <F extends FileFacts>(
  { id, file, matches, document }: In<F, 'trashed'>,
  note: string,
): LineFile<F> => ({ id, file, state: 'done', document, alreadyExisted: matches, note });
