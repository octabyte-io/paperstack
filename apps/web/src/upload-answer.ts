import { z } from 'zod';
import { documentIn } from './document-answer';
import { formatSize } from './document-format';
import type { Document } from './document-list';
import {
  documentNotAvailableText,
  levelTooLowText,
  secondsToWait,
  tooManyRequestsText,
} from './form-problem';
import { isLevelTooLow, isNotAllowed } from './lib/api/not-allowed';
import { isRateLimited } from './lib/api/rate-limited';
import type { components } from './lib/api/schema.gen';
import { isSessionEnded } from './lib/api/session-ended';
import { allowedTypesPhrase, type UploadLimits } from './upload-limits';

// What an upload of one file is checked against and how the api's answers to it read: the early
// refusals before sending, the saved document, the documents already keeping the same bytes, and
// why sending failed. Plain TypeScript, shared by the upload line and the "Upload new version"
// pop-up.

/**
 * What the upload line needs to know about the picked file (a browser `File` has its name and
 * size), and the folder it goes into, if any.
 */
export interface FileFacts {
  name: string;
  size: number;
  folder?: { id: string; name: string } | undefined;
  /** The document this file becomes a new version of, when it isn't a new document. */
  newVersionOf?: string | undefined;
}

/**
 * How sending the file ended: the api answered (any status, with its `Retry-After` header when it
 * sent one), or the connection dropped first.
 */
export type UploadOutcome =
  | { kind: 'answered'; status: number; body: unknown; retryAfter?: string }
  | { kind: 'connection-dropped' };

/** How long an upload refused for too many uploads waits when the refusal says no wait. */
const pauseWithoutWait = 5;

/**
 * How many seconds the upload line pauses for when `outcome` is the flood limit's refusal
 * (`429 rate_limited`): its `Retry-After`, or a few seconds without a usable one. Nothing for
 * any other outcome.
 */
export function pauseFor(outcome: UploadOutcome): number | undefined {
  if (outcome.kind !== 'answered' || !isRateLimited(outcome.status, outcome.body)) return;
  return secondsToWait(outcome.retryAfter) ?? pauseWithoutWait;
}

const connectionDropped = 'The upload stopped because the connection dropped. Nothing was saved.';
const notAProblem = "The upload failed: PaperStack's server didn't answer as expected.";
export const roleLost = 'Your role no longer allows uploading. Nothing was saved.';

/** The parts of an upload's problem answer the line reads; `maxSizeBytes` comes with a 413. */
const UploadProblem = z.object({
  code: z.string().optional(),
  detail: z.string(),
  maxSizeBytes: z.number().optional(),
});

function tooLarge(file: FileFacts, maxSizeBytes: number): string {
  return `${file.name} is ${formatSize(file.size)}. The largest file you can upload is ${formatSize(maxSizeBytes)}.`;
}

/** The file name's last extension in small letters ("jpeg" for "PHOTO.JPEG"), or nothing ("scan", ".env", "scan."). */
function extensionOf(name: string): string | undefined {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : undefined;
}

/** The early type refusal of `file`, when its extension is not one of the allowed ones. */
function wrongExtension(file: FileFacts, { allowedTypes }: UploadLimits): string | undefined {
  const extension = extensionOf(file.name);
  if (allowedTypes === null || extension === undefined) return;
  if (allowedTypes.some(({ extensions }) => extensions.includes(extension))) return;
  return `${file.name} can't be uploaded: .${extension} files aren't allowed. Allowed types: ${allowedTypesPhrase(allowedTypes)}`;
}

/**
 * The check before sending, for each picked file: the red row's message when `file` can't be
 * uploaded (its extension isn't allowed, or else it is over the size limit), else nothing. A file
 * with no extension is sent and the api decides.
 */
export function refusalMessage(file: FileFacts, limits: UploadLimits): string | undefined {
  return (
    wrongExtension(file, limits) ??
    (file.size > limits.maxSizeBytes ? tooLarge(file, limits.maxSizeBytes) : undefined)
  );
}

/** A document already kept that a picked file's bytes match, from `GET /api/v1/uploads/duplicates`. */
export type DuplicateMatch = components['schemas']['DuplicateMatch'];

/** A document already kept that a file's bytes match, as the api answers it, checked against its type. */
const DuplicateMatchAnswer: z.ZodType<DuplicateMatch> = z.object({
  documentId: z.string(),
  title: z.string(),
  versionNumber: z.number(),
  isCurrentVersion: z.boolean(),
  inTrash: z.boolean(),
});

/**
 * The documents already keeping the same bytes, as the Duplicate check and a kept upload's answer
 * name them.
 */
export const DuplicatesAnswer = z.object({ duplicateOf: z.array(DuplicateMatchAnswer) });

/** The new document when the upload succeeded (the api answers it with `201`), else nothing. */
export function savedDocument(outcome: UploadOutcome): Document | undefined {
  if (outcome.kind !== 'answered' || outcome.status !== 201) return;
  return documentIn(outcome.body);
}

/**
 * The api's type refusal (`415`) of `file`, judged from what's inside: the allowed types are
 * listed, and the api's `detail` is used only when there is no list to show.
 */
function wrongInside(file: FileFacts, limits?: UploadLimits, detail?: string): string {
  const allowedTypes = limits?.allowedTypes ?? null;
  if (allowedTypes === null) return detail ?? notAProblem;
  return `${file.name} can't be uploaded: what's inside isn't an allowed type of file, whatever its name says. Allowed types: ${allowedTypesPhrase(allowedTypes)}`;
}

/**
 * Whether `outcome` says the folder the file was going into isn't available any more: deleted, or
 * now hidden from the person (`404 folder_not_found`, the same answer for both).
 */
export function isFolderGone(outcome: UploadOutcome): boolean {
  if (outcome.kind !== 'answered' || outcome.status !== 404) return false;
  return UploadProblem.safeParse(outcome.body).data?.code === 'folder_not_found';
}

/** Why a file going into `folder`, which isn't available any more, wasn't saved. */
export const folderGoneMessage = (folder: { name: string }) =>
  `The folder '${folder.name}' isn't available any more, so this file wasn't saved.`;

/**
 * Why the upload of `file` failed, worded from how it ended and the `limits` it was checked
 * against, and whether trying again could help.
 */
export function uploadFailure(
  file: FileFacts,
  outcome: UploadOutcome,
  limits?: UploadLimits,
): { message: string; canRetry: boolean } {
  if (outcome.kind === 'connection-dropped') return { message: connectionDropped, canRetry: true };
  const problem = UploadProblem.safeParse(outcome.body);
  // Kept, but its answer isn't a document: sending it again would keep it twice.
  if (outcome.status === 201) return { message: notAProblem, canRetry: false };
  const limit = problem.data?.maxSizeBytes ?? limits?.maxSizeBytes;
  if (outcome.status === 413 && limit !== undefined) {
    return { message: tooLarge(file, limit), canRetry: false };
  }
  if (outcome.status === 415) {
    return { message: wrongInside(file, limits, problem.data?.detail), canRetry: false };
  }
  // The folder was deleted, or hidden from the person, while the file was on its way.
  if (file.folder && isFolderGone(outcome)) {
    return { message: folderGoneMessage(file.folder), canRetry: false };
  }
  // The document a new version was for was deleted meanwhile: it can't be sent there any more.
  if (outcome.status === 404 && problem.data?.code === 'document_not_found') {
    return { message: documentNotAvailableText, canRetry: false };
  }
  // Too many uploads at once (the "Upload new version" pop-up; the line pauses instead).
  if (isRateLimited(outcome.status, outcome.body)) {
    return { message: tooManyRequestsText(outcome.retryAfter), canRetry: true };
  }
  // The role no longer allows uploading: trying again can't help (the page refreshes meanwhile).
  if (isNotAllowed(outcome.status, outcome.body)) return { message: roleLost, canRetry: false };
  // The level in the file's folder no longer allows uploading there (the page refreshes meanwhile).
  if (isLevelTooLow(outcome.status, outcome.body))
    return { message: levelTooLowText, canRetry: false };
  // The session ended: the page is going to sign-in, where nothing here can be tried again.
  const canRetry = !isSessionEnded(outcome.status, outcome.body);
  return { message: problem.data?.detail ?? notAProblem, canRetry };
}
