import { documentIn } from './document-answer';
import type { Document } from './document-list';
import { Problem, rateLimitedText } from './form-problem';

/**
 * What came of restoring a version: the document with its new version on top; nothing done, as
 * the version was already the newest (someone added one meanwhile); or not done, with why.
 */
export type RestoreVersionOutcome =
  | { kind: 'restored'; document: Document }
  | { kind: 'current' }
  | { kind: 'failed'; message: string };

/** The problem codes whose own words say better than ours why a restore failed. */
const clearerInApiWords = new Set(['document_not_found', 'storage_full', 'level_too_low']);

/** "v1", as the toasts and chips name version `number`. */
export const shortVersionName = (number: number): string => `v${String(number)}`;

/** The toast after restoring version `from` as the document's new version: "v1 restored as v4". */
export const restoredLine = (from: number, document: Document): string =>
  `${shortVersionName(from)} restored as ${shortVersionName(document.versionNumber)}`;

/**
 * Turns the answer to `POST /api/v1/documents/:id/versions/:number/restore` (status 0 when the api
 * didn't answer) into what the Versions tab does next. A failure always says nothing was changed:
 * "v1 couldn't be restored. Nothing was changed.", or the api's own words when the document went
 * to the trash meanwhile or storage is full.
 */
export function restoreVersionOutcome(
  number: number,
  status: number,
  body: unknown,
): RestoreVersionOutcome {
  const document = status === 201 ? documentIn(body) : undefined;
  if (document) return { kind: 'restored', document };
  const problem = Problem.safeParse(body).data;
  if (problem?.code === 'version_is_current') return { kind: 'current' };
  const why =
    problem && clearerInApiWords.has(problem.code)
      ? problem.detail
      : ['Nothing was changed.', rateLimitedText(body)].filter(Boolean).join(' ');
  return { kind: 'failed', message: `${shortVersionName(number)} couldn't be restored. ${why}` };
}
