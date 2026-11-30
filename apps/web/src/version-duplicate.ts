import { panelAddress } from './document-link';
import type { DuplicateMatch } from './upload-answer';
import {
  duplicateWarning,
  firstMatchParts,
  joined,
  type SentencePart,
  versionLabel,
} from './upload-panel-view';

// What the "Upload new version" pop-up says when the picked file is a Duplicate: one message,
// picked from the check's matches, and the saved message when the check couldn't run. Plain
// TypeScript; matches on the document itself are told apart by `documentId`.

/** What a button under the warning does. */
export type WarningAction = 'restore' | 'uploadAnyway' | 'chooseAnother' | 'cancel';

/** One button under the warning, in order; `main` marks the one the person most likely wants. */
export interface WarningButton {
  action: WarningAction;
  label: string;
  main?: true;
}

/** The pop-up's warning about the picked file, and the buttons it offers (Cancel always last). */
export interface VersionWarning {
  parts: SentencePart[];
  buttons: WarningButton[];
  /** The older version of this document the file is the same as, when that is the match. */
  olderVersion?: number;
}

const cancel: WarningButton = { action: 'cancel', label: 'Cancel' };
const uploadAnyway: WarningButton = { action: 'uploadAnyway', label: 'Upload anyway' };

/** Whether `warning` offers the button that does `action`. */
export const offers = (warning: VersionWarning | undefined, action: WarningAction) =>
  warning?.buttons.some((button) => button.action === action) === true;

/** The matches on other documents, those not in the trash first (kept in the api's order). */
const otherDocuments = (matches: readonly DuplicateMatch[], documentId: string) =>
  matches
    .filter((match) => match.documentId !== documentId)
    .sort((a, b) => Number(a.inTrash) - Number(b.inTrash));

/**
 * The one warning for a file picked to become a new version of document `documentId`, by
 * priority: the same as its current version ("so nothing would change", Choose another file
 * only), the same as an older version of it (Restore vN first, then Upload anyway), then another
 * document not in the trash, then a
 * trashed one, worded as the upload panel words them (the first named, "and N more"). Nothing
 * when the check named no match.
 */
export function versionWarning(
  matches: readonly DuplicateMatch[],
  documentId: string,
): VersionWarning | undefined {
  const own = matches.find((match) => match.documentId === documentId);
  if (own?.isCurrentVersion) {
    const version = versionLabel(own.versionNumber);
    return {
      parts: [
        `This file is the same as the current version (${version}), so nothing would change.`,
      ],
      buttons: [{ action: 'chooseAnother', label: 'Choose another file', main: true }, cancel],
    };
  }
  if (own) {
    const version = versionLabel(own.versionNumber);
    return {
      parts: [`This file is the same as ${version} of this document.`],
      buttons: [
        { action: 'restore', label: `Restore ${version}`, main: true },
        uploadAnyway,
        cancel,
      ],
      olderVersion: own.versionNumber,
    };
  }
  const others = otherDocuments(matches, documentId);
  if (others.length === 0) return undefined;
  return { parts: duplicateWarning(others), buttons: [uploadAnyway, cancel] };
}

/**
 * The second sentence of the saved message ("Saved as v3. Same file as v1.") when the api's reply
 * to a new version of document `documentId` names a match: an older version of it first, else the
 * first other document (its version when not the newest, "in the trash", "and N more"), as a link.
 * Nothing when the reply names no match.
 */
export function savedSameFile(
  matches: readonly DuplicateMatch[],
  documentId: string,
): SentencePart[] | undefined {
  const own = matches.find((match) => match.documentId === documentId);
  if (own) {
    const href = panelAddress('/', own.documentId);
    return ['Same file as ', { text: versionLabel(own.versionNumber), href }, '.'];
  }
  const others = firstMatchParts(otherDocuments(matches, documentId));
  return others.length > 0 ? joined(['Same file as ', ...others, '.']) : undefined;
}
